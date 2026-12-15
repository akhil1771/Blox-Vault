import { randomBytes } from 'node:crypto';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  DEPOSIT_AMOUNTS,
  blackjackPanel,
  depositExistingPanel,
  depositOpenedPanel,
  depositSoonPanel,
  errorPanel,
  expiredGamePanel,
  formatMultiplier,
  formatRobux,
  gameAnimationPanel,
  gameResultPanel,
  minesActivePanel,
  minesResultPanel,
  ticketClosedPanel,
  ticketPrivatePanel,
  walletPanel,
} from './ui.js';
import {
  LIMBO_MAX_TARGET,
  LIMBO_MIN_TARGET,
  MAX_BET,
  flipCoin,
  handValue,
  hitBlackjack,
  placeMines as randomMines,
  resolveCoinflip,
  resolveDice,
  resolveLimbo,
  resolveMinesCashout,
  resolveSlots,
  rollDice,
  rollLimbo,
  rollSlots,
  slotLabel,
  standBlackjack,
  startBlackjack as dealBlackjack,
} from './games.js';

const V2_FLAG = MessageFlags.IsComponentsV2;
const V2_EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
const GAME_TTL_MS = 5 * 60_000;
const SESSION_GRACE_MS = 60 * 60_000;
const MAX_ANIMATION_FRAMES = 3;
const MINES_GRID_SIZE = 25;
const MIN_MINES = 1;
const MAX_MINES = 24;

function capitalize(text) {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function newGameId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
}

function outcomeStatus(profit, amount, payout) {
  if (profit > 0) {
    return 'win';
  }
  if (payout === amount) {
    return 'push';
  }
  return 'loss';
}

function outcomeLine(profit, amount, payout) {
  if (profit > 0) {
    return `**Outcome** · Win · **+${formatRobux(profit)}** profit`;
  }
  if (payout === amount) {
    return '**Outcome** · Push · bet returned';
  }
  return `**Outcome** · Loss · **-${formatRobux(amount)}**`;
}

function slotsLine(outcome) {
  if (outcome.outcome === 'win') {
    return `**Outcome** · Win · **${outcome.multiplier}×** payout`;
  }
  if (outcome.outcome === 'push') {
    return '**Outcome** · Push · bet returned';
  }
  return '**Outcome** · Loss · no match';
}

function limboFrameValues(result) {
  return [0.12, 0.35, 0.68].map((fraction) => {
    const value = 1 + (result - 1) * fraction;
    return Math.max(1, Math.round(value * 100) / 100);
  });
}

function blackjackOutcomeLines(state) {
  const playerTotal = handValue(state.player);
  const dealerTotal = handValue(state.dealer);
  let summary;

  if (state.outcome === 'win') {
    if (state.playerNatural) {
      summary = 'Blackjack. Your first two cards total 21 and pay 3:2.';
    } else if (dealerTotal > 21) {
      summary = `The dealer busted with **${dealerTotal}**.`;
    } else {
      summary = `Your **${playerTotal}** beats the dealer's **${dealerTotal}**.`;
    }
  } else if (state.outcome === 'push') {
    summary = state.playerNatural
      ? 'Push. Both sides have blackjack.'
      : `Push. Both hands total **${playerTotal}**.`;
  } else if (playerTotal > 21) {
    summary = `Your hand busted with **${playerTotal}**.`;
  } else if (state.dealerNatural) {
    summary = 'The dealer has blackjack.';
  } else {
    summary = `The dealer's **${dealerTotal}** beats your **${playerTotal}**.`;
  }

  return [summary, outcomeLine(state.profit, state.amount, state.payout)];
}

function memberHasStaffRole(interaction, staffRoleId) {
  if (!staffRoleId) {
    return false;
  }
  const roles = interaction.member?.roles;
  if (!roles) {
    return false;
  }
  if (Array.isArray(roles)) {
    return roles.includes(staffRoleId);
  }
  return roles.cache?.has(staffRoleId) ?? false;
}

function pruneExpiredSessions(sessions, now) {
  for (const [gameId, session] of sessions) {
    if (now - session.expiresAt > SESSION_GRACE_MS) {
      sessions.delete(gameId);
    }
  }
}

export function createInteractionHandler({
  store,
  tickets,
  config,
  logger = console,
  startBlackjack = dealBlackjack,
  placeMines = randomMines,
}) {
  const blackjackGames = new Map();
  const minesGames = new Map();
  const frameDelayMs = config?.animationDelayMs ?? 380;

  async function replyEphemeral(interaction, panel) {
    await interaction.reply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
  }

  async function replyWithError(interaction) {
    if (!interaction.isRepliable()) {
      return;
    }
    const components = [
      errorPanel('Something Went Wrong', 'The action could not be completed. Please try again.'),
    ];
    try {
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ components, flags: V2_FLAG });
      } else if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ components, flags: V2_EPHEMERAL_FLAGS });
      } else {
        await interaction.reply({ components, flags: V2_EPHEMERAL_FLAGS });
      }
    } catch (error) {
      logger.warn(`[interactions] Could not send error reply: ${error.message}`);
    }
  }

  async function editInsufficient(interaction, amount, balance) {
    await interaction.editReply({
      components: [
        errorPanel(
          'Not Enough Robux',
          `This bet needs **${formatRobux(amount)}**, but your wallet has ` +
            `**${formatRobux(balance)}**.\n\nCheck your balance with \`/wallet\`.`,
        ),
      ],
      flags: V2_FLAG,
    });
  }

  async function debitStake(guildId, userId, amount) {
    return store.updateWallet(guildId, userId, (wallet) => {
      if (wallet.balance < amount) {
        return { insufficient: true };
      }
      wallet.balance -= amount;
      wallet.totalWagered += amount;
      wallet.gamesPlayed += 1;
      return { insufficient: false };
    });
  }

  async function creditPayout(guildId, userId, payout, profit) {
    const { wallet } = await store.updateWallet(guildId, userId, (wallet) => {
      wallet.balance += payout;
      if (profit > 0) {
        wallet.wins += 1;
        wallet.totalWon += profit;
      }
    });
    return wallet;
  }

  async function runGame(interaction, { amount, play, frames, build }) {
    await interaction.deferReply();

    const { wallet, result } = await store.updateWallet(
      interaction.guildId,
      interaction.user.id,
      (wallet) => {
        if (wallet.balance < amount) {
          return { insufficient: true };
        }

        wallet.balance -= amount;
        const outcome = play();
        const payout = outcome.payout ?? 0;
        const profit = payout - amount;

        wallet.balance += payout;
        wallet.totalWagered += amount;
        wallet.totalWon += Math.max(profit, 0);
        wallet.gamesPlayed += 1;
        if (profit > 0) {
          wallet.wins += 1;
        }

        return { ...outcome, payout, profit };
      },
    );

    if (result.insufficient) {
      await editInsufficient(interaction, amount, wallet.balance);
      return;
    }

    const animationPanels = frames ? frames(result, amount).slice(0, MAX_ANIMATION_FRAMES) : [];
    for (const panel of animationPanels) {
      await interaction.editReply({ components: [panel], flags: V2_FLAG });
      if (frameDelayMs > 0) {
        await wait(frameDelayMs);
      }
    }

    await interaction.editReply({ components: [build(result, wallet, amount)], flags: V2_FLAG });
  }

  async function handleWallet(interaction) {
    await interaction.deferReply();
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    await interaction.editReply({ components: [walletPanel(wallet)], flags: V2_FLAG });
  }

  async function handleDeposit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ticket = await tickets.openTicket(interaction.guild, interaction.user);
    const panel = ticket.existing
      ? depositExistingPanel(ticket.channel.id, ticket.expiresAt)
      : depositOpenedPanel(ticket.channel.id, ticket.expiresAt);
    await interaction.editReply({ components: [panel], flags: V2_FLAG });
  }

  async function handleCoinflip(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const choice = interaction.options.getString('choice', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!['heads', 'tails'].includes(choice)) {
      await replyEphemeral(interaction, errorPanel('Invalid Choice', 'Pick heads or tails.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => {
        const result = flipCoin();
        return resolveCoinflip(amount, choice, result);
      },
      frames: () =>
        ['Heads', 'Tails', 'Heads'].map((side) =>
          gameAnimationPanel({
            title: 'Coinflip',
            quote: [`**Flipping** · ${side}`, 'The coin is in the air.'],
            fields: [{ label: 'Your pick', value: `**${capitalize(choice)}**` }],
            amount,
          }),
        ),
      build: (outcome, wallet) =>
        gameResultPanel({
          title: 'Coinflip',
          quote: [
            `The coin landed on **${capitalize(outcome.result)}**.`,
            outcomeLine(outcome.profit, amount, outcome.payout),
          ],
          fields: [
            { label: 'Your pick', value: `**${capitalize(choice)}**` },
            { label: 'Result', value: `**${capitalize(outcome.result)}**` },
          ],
          amount,
          payout: outcome.payout,
          balance: wallet.balance,
          outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
        }),
    });
  }

  async function handleLimbo(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const target = Math.round((interaction.options.getNumber('target') ?? 2) * 100) / 100;

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!Number.isFinite(target) || target < LIMBO_MIN_TARGET || target > LIMBO_MAX_TARGET) {
      await replyEphemeral(
        interaction,
        errorPanel('Invalid Target', 'The target must be between **1.01×** and **100×**.'),
      );
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveLimbo(amount, target, rollLimbo()),
      frames: (outcome) =>
        limboFrameValues(outcome.result).map((value) =>
          gameAnimationPanel({
            title: 'Limbo',
            quote: [
              `**Rolling** · ${formatMultiplier(value)}`,
              `Target · ${formatMultiplier(target)}`,
            ],
            fields: [
              { label: 'Target', value: `**${formatMultiplier(target)}**` },
              { label: 'Rolled', value: `**${formatMultiplier(value)}**` },
            ],
            amount,
          }),
        ),
      build: (outcome, wallet) =>
        gameResultPanel({
          title: 'Limbo',
          quote: [
            `You aimed for **${formatMultiplier(target)}** and rolled ` +
              `**${formatMultiplier(outcome.result)}**.`,
            outcomeLine(outcome.profit, amount, outcome.payout),
          ],
          fields: [
            { label: 'Target', value: `**${formatMultiplier(target)}**` },
            { label: 'Rolled', value: `**${formatMultiplier(outcome.result)}**` },
          ],
          amount,
          payout: outcome.payout,
          balance: wallet.balance,
          outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
        }),
    });
  }

  async function handleDice(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const guess = interaction.options.getInteger('guess', true);

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!Number.isInteger(guess) || guess < 1 || guess > 6) {
      await replyEphemeral(interaction, errorPanel('Invalid Guess', 'Pick a number from 1 to 6.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveDice(amount, guess, rollDice()),
      frames: () =>
        [0, 1, 2]
          .map(() => rollDice())
          .map((value) =>
            gameAnimationPanel({
              title: 'Dice',
              quote: [`**Rolling** · ${value}`, `You picked **${guess}**.`],
              fields: [
                { label: 'Your pick', value: `**${guess}**` },
                { label: 'Rolled', value: `**${value}**` },
              ],
              amount,
            }),
          ),
      build: (outcome, wallet) =>
        gameResultPanel({
          title: 'Dice',
          quote: [
            `You picked **${guess}** and rolled **${outcome.result}**.`,
            outcomeLine(outcome.profit, amount, outcome.payout),
          ],
          fields: [
            { label: 'Your pick', value: `**${guess}**` },
            { label: 'Rolled', value: `**${outcome.result}**` },
          ],
          amount,
          payout: outcome.payout,
          balance: wallet.balance,
          outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
        }),
    });
  }

  async function handleSlots(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveSlots(amount, rollSlots()),
      frames: () =>
        [0, 1, 2]
          .map(() => rollSlots())
          .map((reels) =>
            gameAnimationPanel({
              title: 'Slots',
              quote: [`**Spinning** · ${reels.map(slotLabel).join(' · ')}`, 'Reels are spinning.'],
              amount,
            }),
          ),
      build: (outcome, wallet) => {
        const reels = outcome.reels.map(slotLabel).join(' · ');
        const resultLabel =
          outcome.outcome === 'win' ? 'Win' : outcome.outcome === 'push' ? 'Push' : 'Loss';
        return gameResultPanel({
          title: 'Slots',
          quote: [`**Reels** · ${reels}`, slotsLine(outcome)],
          fields: [
            { label: 'Multiplier', value: `**${outcome.multiplier}×**` },
            { label: 'Outcome', value: `**${resultLabel}**` },
          ],
          amount,
          payout: outcome.payout,
          balance: wallet.balance,
          outcome: outcome.outcome,
        });
      },
    });
  }

  function blackjackActivePanel(session) {
    return blackjackPanel({
      gameId: session.gameId,
      ownerId: session.userId,
      amount: session.amount,
      player: session.state.player,
      dealer: session.state.dealer,
      revealDealer: false,
      quote: ['Your turn. Hit or stand.'],
      expiresAt: session.expiresAt,
    });
  }

  function blackjackFinalPanel(session, balance) {
    const state = session.state;
    return blackjackPanel({
      ownerId: session.userId,
      amount: session.amount,
      player: state.player,
      dealer: state.dealer,
      revealDealer: true,
      outcome: state.outcome,
      payout: state.payout,
      balance,
      quote: blackjackOutcomeLines(state),
    });
  }

  async function handleBlackjack(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }

    await interaction.deferReply();
    const { wallet, result } = await debitStake(interaction.guildId, interaction.user.id, amount);
    if (result.insufficient) {
      await editInsufficient(interaction, amount, wallet.balance);
      return;
    }

    const state = startBlackjack(amount);
    const session = {
      gameId: newGameId('bj'),
      userId: interaction.user.id,
      guildId: interaction.guildId,
      amount,
      state,
      expiresAt: Date.now() + GAME_TTL_MS,
      settling: false,
    };

    if (state.phase === 'done') {
      const finalWallet = await creditPayout(
        session.guildId,
        session.userId,
        state.payout,
        state.profit,
      );
      await interaction.editReply({
        components: [blackjackFinalPanel(session, finalWallet.balance)],
        flags: V2_FLAG,
      });
      return;
    }

    pruneExpiredSessions(blackjackGames, Date.now());
    blackjackGames.set(session.gameId, session);
    await interaction.editReply({ components: [blackjackActivePanel(session)], flags: V2_FLAG });
  }

  async function handleBlackjackButton(interaction) {
    const [, action, gameId] = interaction.customId.split(':');
    const session = blackjackGames.get(gameId);
    if (!session) {
      await replyEphemeral(
        interaction,
        errorPanel('Game Not Active', 'This blackjack game has ended or is no longer available.'),
      );
      return;
    }
    if (interaction.user.id !== session.userId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Game', `Only <@${session.userId}> can use the buttons in this game.`),
      );
      return;
    }
    if (session.expiresAt <= Date.now()) {
      blackjackGames.delete(gameId);
      await interaction.deferUpdate();
      await interaction.editReply({ components: [expiredGamePanel('Blackjack')], flags: V2_FLAG });
      return;
    }
    if (!['hit', 'stand'].includes(action)) {
      await replyEphemeral(
        interaction,
        errorPanel('Unknown Action', 'This game action is not available.'),
      );
      return;
    }
    if (session.settling) {
      await replyEphemeral(
        interaction,
        errorPanel('Game In Progress', 'This game is already finishing. Please wait a moment.'),
      );
      return;
    }

    session.state = action === 'hit' ? hitBlackjack(session.state) : standBlackjack(session.state);
    await interaction.deferUpdate();

    if (session.state.phase === 'done') {
      session.settling = true;
      const wallet = await creditPayout(
        session.guildId,
        session.userId,
        session.state.payout,
        session.state.profit,
      );
      blackjackGames.delete(gameId);
      await interaction.editReply({
        components: [blackjackFinalPanel(session, wallet.balance)],
        flags: V2_FLAG,
      });
      return;
    }

    await interaction.editReply({ components: [blackjackActivePanel(session)], flags: V2_FLAG });
  }

  function minesActivePanelFor(session) {
    const safePicks = session.revealed.length;
    const { multiplier, payout } = resolveMinesCashout(
      session.amount,
      session.mineCount,
      safePicks,
    );
    return minesActivePanel({
      gameId: session.gameId,
      ownerId: session.userId,
      amount: session.amount,
      mineCount: session.mineCount,
      revealed: session.revealed,
      safePicks,
      multiplier,
      cashoutValue: payout,
      expiresAt: session.expiresAt,
    });
  }

  function minesFinalPanelFor(session, { outcome, payout, balance, multiplier, quote }) {
    return minesResultPanel({
      amount: session.amount,
      mineCount: session.mineCount,
      revealed: session.revealed,
      mines: session.mines,
      outcome,
      payout,
      balance,
      safePicks: session.revealed.length,
      multiplier,
      quote,
    });
  }

  async function handleMines(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const mineCount = interaction.options.getInteger('mines') ?? 3;

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!Number.isInteger(mineCount) || mineCount < MIN_MINES || mineCount > MAX_MINES) {
      await replyEphemeral(
        interaction,
        errorPanel('Invalid Mine Count', 'Pick a number of mines from **1** to **24**.'),
      );
      return;
    }

    await interaction.deferReply();
    const { wallet, result } = await debitStake(interaction.guildId, interaction.user.id, amount);
    if (result.insufficient) {
      await editInsufficient(interaction, amount, wallet.balance);
      return;
    }

    pruneExpiredSessions(minesGames, Date.now());
    const session = {
      gameId: newGameId('ms'),
      userId: interaction.user.id,
      guildId: interaction.guildId,
      amount,
      mineCount,
      mines: placeMines(mineCount),
      revealed: [],
      expiresAt: Date.now() + GAME_TTL_MS,
      settling: false,
    };
    minesGames.set(session.gameId, session);
    await interaction.editReply({ components: [minesActivePanelFor(session)], flags: V2_FLAG });
  }

  async function handleMinesButton(interaction) {
    const [, action, gameId, rawIndex] = interaction.customId.split(':');
    const session = minesGames.get(gameId);
    if (!session) {
      await replyEphemeral(
        interaction,
        errorPanel('Game Not Active', 'This mines game has ended or is no longer available.'),
      );
      return;
    }
    if (interaction.user.id !== session.userId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Game', `Only <@${session.userId}> can use the buttons in this game.`),
      );
      return;
    }
    if (session.expiresAt <= Date.now()) {
      minesGames.delete(gameId);
      await interaction.deferUpdate();
      await interaction.editReply({ components: [expiredGamePanel('Mines')], flags: V2_FLAG });
      return;
    }
    if (session.settling) {
      await replyEphemeral(
        interaction,
        errorPanel('Game In Progress', 'This game is already finishing. Please wait a moment.'),
      );
      return;
    }

    if (action === 'reveal') {
      const index = Number(rawIndex);
      if (!Number.isInteger(index) || index < 0 || index >= MINES_GRID_SIZE) {
        await replyEphemeral(interaction, errorPanel('Invalid Tile', 'Pick a tile from the grid.'));
        return;
      }
      if (session.revealed.includes(index)) {
        await replyEphemeral(
          interaction,
          errorPanel('Tile Already Open', 'Pick another tile that is still closed.'),
        );
        return;
      }

      if (session.mines.has(index)) {
        session.settling = true;
        await interaction.deferUpdate();
        const wallet = await creditPayout(session.guildId, session.userId, 0, -session.amount);
        minesGames.delete(gameId);
        const quote = [
          `You hit a mine on tile **${index + 1}** after **${session.revealed.length}** safe picks.`,
          outcomeLine(-session.amount, session.amount, 0),
        ];
        const panel = minesFinalPanelFor(session, {
          outcome: 'loss',
          payout: 0,
          balance: wallet.balance,
          multiplier: 0,
          quote,
        });
        await interaction.editReply({ components: [panel], flags: V2_FLAG });
        return;
      }

      session.revealed.push(index);
      await interaction.deferUpdate();
      await interaction.editReply({ components: [minesActivePanelFor(session)], flags: V2_FLAG });
      return;
    }

    if (action === 'cashout') {
      if (session.revealed.length === 0) {
        await replyEphemeral(
          interaction,
          errorPanel('Nothing to Cash Out', 'Reveal at least one safe tile first.'),
        );
        return;
      }

      session.settling = true;
      const { multiplier, payout, profit } = resolveMinesCashout(
        session.amount,
        session.mineCount,
        session.revealed.length,
      );
      await interaction.deferUpdate();
      const wallet = await creditPayout(session.guildId, session.userId, payout, profit);
      minesGames.delete(gameId);
      const quote = [
        `You cashed out after **${session.revealed.length}** safe picks at **${formatMultiplier(multiplier)}**.`,
        outcomeLine(profit, session.amount, payout),
      ];
      const panel = minesFinalPanelFor(session, {
        outcome: 'win',
        payout,
        balance: wallet.balance,
        multiplier,
        quote,
      });
      await interaction.editReply({ components: [panel], flags: V2_FLAG });
      return;
    }

    await replyEphemeral(
      interaction,
      errorPanel('Unknown Action', 'This game action is not available.'),
    );
  }

  async function handleDepositSelect(interaction) {
    const ownerId = interaction.customId.split(':')[1] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(interaction, ticketPrivatePanel(ownerId));
      return;
    }

    const amount = Number(interaction.values[0]);
    if (!DEPOSIT_AMOUNTS.includes(amount)) {
      await replyEphemeral(
        interaction,
        errorPanel('Invalid Amount', 'Pick one of the Robux amounts from the menu.'),
      );
      return;
    }

    await replyEphemeral(interaction, depositSoonPanel(amount));
  }

  async function handleTicketClose(interaction) {
    const ownerId = interaction.customId.split(':')[1] ?? '';
    const canClose =
      interaction.user.id === ownerId ||
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
      memberHasStaffRole(interaction, config.staffRoleId);

    if (!canClose) {
      await replyEphemeral(
        interaction,
        errorPanel(
          'Cannot Close Ticket',
          'Only the ticket owner or a staff member can close this ticket.',
        ),
      );
      return;
    }

    await replyEphemeral(interaction, ticketClosedPanel());
    tickets.closeLater(interaction.channelId);
  }

  async function handleChatInputCommand(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await replyEphemeral(interaction, errorPanel('Server Only', 'Use this command inside a server.'));
      return;
    }

    switch (interaction.commandName) {
      case 'wallet':
        await handleWallet(interaction);
        break;
      case 'deposit':
        await handleDeposit(interaction);
        break;
      case 'coinflip':
        await handleCoinflip(interaction);
        break;
      case 'limbo':
        await handleLimbo(interaction);
        break;
      case 'dice':
        await handleDice(interaction);
        break;
      case 'slots':
        await handleSlots(interaction);
        break;
      case 'blackjack':
        await handleBlackjack(interaction);
        break;
      case 'mines':
        await handleMines(interaction);
        break;
      default:
        await replyEphemeral(
          interaction,
          errorPanel('Unknown Command', 'This command is not available.'),
        );
    }
  }

  return async function handleInteraction(interaction) {
    try {
      if (interaction.isChatInputCommand()) {
        await handleChatInputCommand(interaction);
      } else if (
        interaction.isStringSelectMenu() &&
        interaction.customId.startsWith('deposit_amount:')
      ) {
        await handleDepositSelect(interaction);
      } else if (interaction.isButton() && interaction.customId.startsWith('ticket_close:')) {
        await handleTicketClose(interaction);
      } else if (interaction.isButton() && interaction.customId.startsWith('blackjack:')) {
        await handleBlackjackButton(interaction);
      } else if (interaction.isButton() && interaction.customId.startsWith('mines:')) {
        await handleMinesButton(interaction);
      }
    } catch (error) {
      const label = interaction.isChatInputCommand()
        ? `/${interaction.commandName}`
        : interaction.isMessageComponent()
          ? interaction.customId
          : 'unknown';
      logger.error(`[interactions] ${label} failed:`, error);
      await replyWithError(interaction);
    }
  };
}
