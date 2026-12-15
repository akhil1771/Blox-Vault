import { randomBytes } from 'node:crypto';
import { MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle, ActionRowBuilder } from 'discord.js';
import {
  DEPOSIT_AMOUNTS,
  accountPanel,
  basePanel,
  betCancelPanel,
  betConfirmPanel,
  betExpiredPanel,
  blackjackPanel,
  depositExistingPanel,
  depositOpenedPanel,
  depositRequestPanel,
  depositSoonPanel,
  errorPanel,
  expiredGamePanel,
  fairPanel,
  formatMultiplier,
  formatRobux,
  gameAnimationPanel,
  gameResultPanel,
  gameStartedPanel,
  minesActivePanel,
  minesResultPanel,
  roomAddMemberPanel,
  roomBuyPanel,
  roomClosedPanel,
  roomManagePanel,
  roomRemoveMemberPanel,
  ticketClosedPanel,
  ticketPrivatePanel,
  transferPanel,
  walletPanel,
} from './ui.js';
import {
  MAX_ROOM_MEMBERS,
  findRoomPlan,
  roomFeeForBet,
} from './rooms.js';
import {
  BLACKJACK_SHOE_SIZE,
  LIMBO_MAX_TARGET,
  LIMBO_MIN_TARGET,
  MAX_BET,
  buildShoe,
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
import {
  MAX_CLIENT_SEED_LENGTH,
  createBetFairness,
  createProvablyFairRng,
  normalizeClientSeed,
} from './fair.js';

const V2_FLAG = MessageFlags.IsComponentsV2;
const V2_EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
const GAME_TTL_MS = 5 * 60_000;
const BET_CONFIRM_TTL_MS = 2 * 60_000;
const SESSION_GRACE_MS = 60 * 60_000;
const MAX_ANIMATION_FRAMES = 3;
const MINES_GRID_SIZE = 25;
const MIN_MINES = 1;
const MAX_MINES = 24;
const SNOWFLAKE = /^\d{17,20}$/;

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

function applyWinTax(amount, payout) {
  const profit = payout - amount;
  if (profit <= 0) {
    return { payout, profit, tax: 0 };
  }
  const tax = Math.floor(profit * 0.05);
  return { payout: payout - tax, profit: profit - tax, tax };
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

function isAdmin(interaction, staffRoleId) {
  if (memberHasStaffRole(interaction, staffRoleId)) {
    return true;
  }
  return Boolean(interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageChannels));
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

function pruneExpiredBets(bets, now) {
  for (const [gameId, bet] of bets) {
    if (now - bet.expiresAt > SESSION_GRACE_MS) {
      bets.delete(gameId);
    }
  }
}

function walletUserFrom(interaction) {
  const user = interaction.user ?? {};
  const member = interaction.member;
  let avatarUrl = null;
  if (typeof user.displayAvatarURL === 'function') {
    try {
      avatarUrl = user.displayAvatarURL({ size: 256, extension: 'png' });
    } catch {
      avatarUrl = null;
    }
  }
  return {
    displayName: member?.displayName ?? user.globalName ?? user.username ?? 'Player',
    avatarUrl,
  };
}

function playInstantOutcome(game, params, amount, rng) {
  switch (game) {
    case 'coinflip':
      return resolveCoinflip(amount, params.choice, flipCoin(rng));
    case 'limbo':
      return resolveLimbo(amount, params.target, rollLimbo(rng));
    case 'dice':
      return resolveDice(amount, params.guess, rollDice(rng));
    case 'slots':
      return resolveSlots(amount, rollSlots(rng));
    default:
      throw new Error(`Unknown instant game: ${game}`);
  }
}

function instantGamePresentation(pending, outcome, balance) {
  const { amount, params } = pending;

  if (pending.game === 'coinflip') {
    const choice = params.choice;
    const frames = ['Heads', 'Tails', 'Heads'].map((side) =>
      gameAnimationPanel({
        title: 'Coinflip',
        quote: [`**Flipping** · ${side}`, 'The coin is in the air.'],
        fields: [{ label: 'Your pick', value: `**${capitalize(choice)}**` }],
        amount,
      }),
    );
    const final = gameResultPanel({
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
      balance,
      outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
      fairness: pending.fairness,
    });
    return { frames, final };
  }

  if (pending.game === 'limbo') {
    const target = params.target;
    const frames = limboFrameValues(outcome.result).map((value) =>
      gameAnimationPanel({
        title: 'Limbo',
        quote: [`**Rolling** · ${formatMultiplier(value)}`, `Target · ${formatMultiplier(target)}`],
        fields: [
          { label: 'Target', value: `**${formatMultiplier(target)}**` },
          { label: 'Rolled', value: `**${formatMultiplier(value)}**` },
        ],
        amount,
      }),
    );
    const final = gameResultPanel({
      title: 'Limbo',
      quote: [
        `You aimed for **${formatMultiplier(target)}** and rolled **${formatMultiplier(outcome.result)}**.`,
        outcomeLine(outcome.profit, amount, outcome.payout),
      ],
      fields: [
        { label: 'Target', value: `**${formatMultiplier(target)}**` },
        { label: 'Rolled', value: `**${formatMultiplier(outcome.result)}**` },
      ],
      amount,
      payout: outcome.payout,
      balance,
      outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
      fairness: pending.fairness,
    });
    return { frames, final };
  }

  if (pending.game === 'dice') {
    const guess = params.guess;
    const frames = [0, 1, 2]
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
      );
    const final = gameResultPanel({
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
      balance,
      outcome: outcomeStatus(outcome.profit, amount, outcome.payout),
      fairness: pending.fairness,
    });
    return { frames, final };
  }

  const frames = [0, 1, 2]
    .map(() => rollSlots())
    .map((reels) =>
      gameAnimationPanel({
        title: 'Slots',
        quote: [`**Spinning** · ${reels.map(slotLabel).join(' · ')}`, 'Reels are spinning.'],
        amount,
      }),
    );
  const resultLabel =
    outcome.outcome === 'win' ? 'Win' : outcome.outcome === 'push' ? 'Push' : 'Loss';
  const final = gameResultPanel({
    title: 'Slots',
    quote: [
      `**Reels** · ${outcome.reels.map(slotLabel).join(' · ')}`,
      slotsLine(outcome),
    ],
    fields: [
      { label: 'Multiplier', value: `**${outcome.multiplier}×**` },
      { label: 'Outcome', value: `**${resultLabel}**` },
    ],
    amount,
    payout: outcome.payout,
    balance,
    outcome: outcome.outcome,
    fairness: pending.fairness,
  });
  return { frames, final };
}

async function resolveMemberNames(guild, ids) {
  const members = [];
  for (const id of ids.slice(0, 25)) {
    let name = `Member ${id.slice(-4)}`;
    try {
      const member =
        guild?.members?.cache?.get(id) ?? (await guild?.members?.fetch?.(id));
      if (member?.displayName) {
        name = member.displayName;
      } else if (member?.user?.username) {
        name = member.user.username;
      }
    } catch {
      // Fall back to the short default name.
    }
    members.push({ id, name: String(name).slice(0, 100) });
  }
  return members;
}

export function createInteractionHandler({
  store,
  tickets,
  rooms = null,
  deposits = null,
  config,
  logger = console,
  startBlackjack = dealBlackjack,
  placeMines = randomMines,
}) {
  const pendingBets = new Map();
  const blackjackGames = new Map();
  const minesGames = new Map();
  const frameDelayMs = config?.animationDelayMs ?? 380;

  async function persistGame(gameType, session) {
    if (typeof store?.saveGame !== 'function') return;
    try {
      const state = { ...session };
      if (gameType === 'mines' && session.mines instanceof Set) {
        state.mines = [...session.mines];
      }
      if (session.revealed && !Array.isArray(session.revealed)) {
        state.revealed = [...session.revealed];
      }
      await store.saveGame({
        gameId: session.gameId,
        gameType,
        guildId: session.guildId,
        userId: session.userId,
        state,
        expiresAt: session.expiresAt,
        roomId: session.roomId ?? null,
      });
    } catch (error) {
      logger?.warn?.(`[games] Failed to persist ${gameType} game ${session.gameId}: ${error.message}`);
    }
  }

  async function dropGame(gameId) {
    if (typeof store?.deleteGame !== 'function' || !gameId) return;
    try {
      await store.deleteGame(gameId);
    } catch (error) {
      logger?.warn?.(`[games] Failed to delete game ${gameId}: ${error.message}`);
    }
  }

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

  async function editPanel(interaction, panel) {
    await interaction.editReply({ components: [panel], flags: V2_FLAG });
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

  async function debitStake(guildId, userId, amount, fee = 0) {
    return store.updateWallet(guildId, userId, (wallet) => {
      const charge = amount + fee;
      if (wallet.balance < charge) {
        return { insufficient: true };
      }
      wallet.balance -= charge;
      wallet.totalWagered += amount;
      wallet.gamesPlayed += 1;
      return { insufficient: false };
    });
  }

  async function creditPayout(guildId, userId, payout, profit) {
    const { wallet } = await store.updateWallet(guildId, userId, (wallet) => {
      wallet.balance += payout;
      wallet.netProfit = (wallet.netProfit ?? 0) + profit;
      if (profit > 0) {
        wallet.wins += 1;
        wallet.totalWon += profit;
      }
    });
    return wallet;
  }

  async function roomPreview(guildId, userId, amount) {
    if (!rooms) {
      return { room: null, fee: roomFeeForBet(amount) };
    }
    return rooms.preview(guildId, userId, amount);
  }

  async function openDepositTicket(interaction) {
    const ticket = await tickets.openTicket(interaction.guild, interaction.user);
    const panel = ticket.existing
      ? depositExistingPanel(ticket.channel.id, ticket.expiresAt)
      : depositOpenedPanel(ticket.channel.id, ticket.expiresAt);
    await editPanel(interaction, panel);
  }

  async function handleWallet(interaction) {
    await interaction.deferReply();
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    await interaction.editReply({
      components: [walletPanel(wallet, walletUserFrom(interaction))],
      flags: V2_FLAG,
    });
  }

  async function handleAccount(interaction) {
    await interaction.deferReply();
    const [wallet, room] = await Promise.all([
      store.getWallet(interaction.guildId, interaction.user.id),
      rooms
        ? rooms.findOwnedRoom(interaction.guildId, interaction.user.id)
        : Promise.resolve(null),
    ]);
    await interaction.editReply({
      components: [accountPanel({ wallet, user: walletUserFrom(interaction), room })],
      flags: V2_FLAG,
    });
  }

  async function handleAccountWallet(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    await interaction.editReply({
      components: [walletPanel(wallet, walletUserFrom(interaction))],
      flags: V2_FLAG,
    });
  }

  async function handleDeposit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await openDepositTicket(interaction);
  }

  async function handleWalletDeposit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await openDepositTicket(interaction);
  }

  async function showRoomHome(interaction, user, notice = null) {
    const owned = rooms ? await rooms.findOwnedRoom(interaction.guildId, user.id) : null;
    if (owned) {
      await editPanel(interaction, roomManagePanel({ room: owned, ownerId: user.id, notice }));
      return;
    }
    await editPanel(interaction, roomBuyPanel({ userId: user.id, notice }));
  }

  async function handleRoom(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await showRoomHome(interaction, interaction.user);
  }

  async function handleWalletRoom(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await showRoomHome(interaction, interaction.user);
  }

  async function startBetConfirmation(interaction, { game, label, amount, params = {}, fields = [] }) {
    await interaction.deferReply();
    const preview = await roomPreview(interaction.guildId, interaction.user.id, amount);
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    if (wallet.balance < amount) {
      await editPanel(
        interaction,
        errorPanel(
          'Not Enough Robux',
          `This bet needs **${formatRobux(amount)}**, but your wallet has ` +
            `**${formatRobux(wallet.balance)}**.\n\nCheck your balance with \`/wallet\`.`,
        ),
      );
      return;
    }

    const fairness = createBetFairness({ wallet });
    pruneExpiredBets(pendingBets, Date.now());
    const gameId = newGameId('bet');
    const pending = {
      gameId,
      game,
      label,
      userId: interaction.user.id,
      guildId: interaction.guildId,
      amount,
      params,
      fields,
      fairness,
      useRoom: false,
      expiresAt: Date.now() + BET_CONFIRM_TTL_MS,
      settling: false,
    };
    pendingBets.set(gameId, pending);
    await editPanel(
      interaction,
      betConfirmPanel({
        gameId,
        ownerId: interaction.user.id,
        gameName: label,
        amount,
        roomFee: preview.fee,
        room: preview.room,
        fields,
        fairness,
        expiresAt: pending.expiresAt,
        useRoom: false,
      }),
    );
  }

  async function renderBetConfirmation(interaction, pending) {
    const preview = await roomPreview(pending.guildId, pending.userId, pending.amount);
    await editPanel(
      interaction,
      betConfirmPanel({
        gameId: pending.gameId,
        ownerId: pending.userId,
        gameName: pending.label,
        amount: pending.amount,
        roomFee: preview.fee,
        room: preview.room,
        fields: pending.fields ?? [],
        fairness: pending.fairness ?? null,
        expiresAt: pending.expiresAt,
        useRoom: pending.useRoom,
      }),
    );
  }

  async function postInstantGame(channel, { frames, final }) {
    const list = (frames ?? []).slice(0, MAX_ANIMATION_FRAMES);
    if (list.length === 0) {
      await channel.send({ components: [final], flags: V2_FLAG });
      return;
    }
    const message = await channel.send({ components: [list[0]], flags: V2_FLAG });
    for (let index = 1; index < list.length; index += 1) {
      if (frameDelayMs > 0) {
        await wait(frameDelayMs);
      }
      await message.edit({ components: [list[index]], flags: V2_FLAG });
    }
    if (frameDelayMs > 0) {
      await wait(frameDelayMs);
    }
    await message.edit({ components: [final], flags: V2_FLAG });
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
      fairness: session.fairness ?? null,
    });
  }

  async function finishInteractiveRoom(session) {
    if (rooms && session.roomId) {
      await rooms.completeGame(session.roomId);
    }
  }

  async function recordExpiredLoss(session) {
    await store.updateWallet(session.guildId, session.userId, (wallet) => {
      wallet.netProfit = (wallet.netProfit ?? 0) - session.amount;
    });
    void dropGame(session.gameId);
    await finishInteractiveRoom(session);
  }

  async function beginBlackjackInRoom(interaction, pending, fee, roomUse, channel) {
    const fairness = pending.fairness ?? null;
    const rng = fairness ? createProvablyFairRng(fairness) : undefined;
    const state = rng
      ? startBlackjack(pending.amount, buildShoe(BLACKJACK_SHOE_SIZE, rng))
      : startBlackjack(pending.amount);
    const session = {
      gameId: newGameId('bj'),
      userId: pending.userId,
      guildId: pending.guildId,
      amount: pending.amount,
      state,
      fairness,
      expiresAt: Date.now() + GAME_TTL_MS,
      settling: false,
      roomId: roomUse?.room.channelId ?? null,
    };
    const startedPanel = gameStartedPanel({
      channelId: channel.id,
      gameName: pending.label,
      amount: pending.amount,
      fee,
      room: roomUse?.room ?? null,
    });

    if (state.phase === 'done') {
      const taxed = applyWinTax(pending.amount, state.payout);
      state.payout = taxed.payout;
      state.profit = taxed.profit;
      const finalWallet = await creditPayout(
        session.guildId,
        session.userId,
        state.payout,
        state.profit,
      );
      await channel.send({
        components: [blackjackFinalPanel(session, finalWallet.balance)],
        flags: V2_FLAG,
      });
      await editPanel(interaction, startedPanel);
      await finishInteractiveRoom(session);
      return;
    }

    pruneExpiredSessions(blackjackGames, Date.now());
    blackjackGames.set(session.gameId, session);
    void persistGame('blackjack', session);
    await channel.send({ components: [blackjackActivePanel(session)], flags: V2_FLAG });
    await editPanel(interaction, startedPanel);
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
      fairness: session.fairness ?? null,
    });
  }

  async function beginMinesInRoom(interaction, pending, fee, roomUse, channel) {
    const mineCount = pending.params.mineCount;
    const fairness = pending.fairness ?? null;
    const rng = fairness ? createProvablyFairRng(fairness) : undefined;
    const mines = rng
      ? placeMines(mineCount, MINES_GRID_SIZE, rng)
      : placeMines(mineCount);
    const session = {
      gameId: newGameId('ms'),
      userId: pending.userId,
      guildId: pending.guildId,
      amount: pending.amount,
      mineCount,
      mines,
      fairness,
      revealed: [],
      expiresAt: Date.now() + GAME_TTL_MS,
      settling: false,
      roomId: roomUse?.room.channelId ?? null,
    };
    pruneExpiredSessions(minesGames, Date.now());
    minesGames.set(session.gameId, session);
    void persistGame('mines', session);
    await channel.send({ components: [minesActivePanelFor(session)], flags: V2_FLAG });
    await editPanel(
      interaction,
      gameStartedPanel({
        channelId: channel.id,
        gameName: pending.label,
        amount: pending.amount,
        fee,
        room: roomUse?.room ?? null,
      }),
    );
  }

  async function executeConfirmedBet(interaction, pending) {
    const { amount, guildId, userId, gameId } = pending;
    const useRoom = Boolean(pending.useRoom);
    let roomUse = null;
    let fee = 0;
    let channel = interaction.channel;

    if (useRoom) {
      if (!rooms) {
        pendingBets.delete(gameId);
        await editPanel(
          interaction,
          errorPanel('Room Unavailable', 'Private rooms are not available right now.'),
        );
        return;
      }
      const preview = await roomPreview(guildId, userId, amount);
      const walletBefore = await store.getWallet(guildId, userId);
      const needed = amount + preview.fee;
      if (walletBefore.balance < needed) {
        pendingBets.delete(gameId);
        await editInsufficient(interaction, needed, walletBefore.balance);
        return;
      }

      roomUse = preview.room
        ? { room: preview.room, created: false, fee: 0 }
        : await rooms.ensureRoom(interaction.guild, interaction.user, amount);
      fee = roomUse.fee;
      channel = await rooms.getChannel(roomUse.room);
      if (!channel) {
        if (roomUse.created) {
          await rooms.closeRoom(roomUse.room, 'Room channel missing', 0);
        }
        pendingBets.delete(gameId);
        await editPanel(
          interaction,
          errorPanel('Room Unavailable', 'The private room could not be opened. No Robux was charged.'),
        );
        return;
      }
    } else {
      const walletBefore = await store.getWallet(guildId, userId);
      if (walletBefore.balance < amount) {
        pendingBets.delete(gameId);
        await editInsufficient(interaction, amount, walletBefore.balance);
        return;
      }
      if (!channel || typeof channel.send !== 'function') {
        pendingBets.delete(gameId);
        await editPanel(
          interaction,
          errorPanel('Channel Unavailable', 'The game channel could not be found. No Robux was charged.'),
        );
        return;
      }
    }

    const charge = amount + fee;

    if (pending.game === 'blackjack' || pending.game === 'mines') {
      const { wallet, result } = await debitStake(guildId, userId, amount, fee);
      if (result.insufficient) {
        if (roomUse?.created) {
          await rooms.closeRoom(roomUse.room, 'Not enough Robux', 0);
        }
        pendingBets.delete(gameId);
        await editInsufficient(interaction, charge, wallet.balance);
        return;
      }
      pendingBets.delete(gameId);
      if (pending.game === 'blackjack') {
        await beginBlackjackInRoom(interaction, pending, fee, roomUse, channel);
      } else {
        await beginMinesInRoom(interaction, pending, fee, roomUse, channel);
      }
      return;
    }

    const { wallet, result } = await store.updateWallet(guildId, userId, (wallet) => {
      if (wallet.balance < charge) {
        return { insufficient: true };
      }
      wallet.balance -= charge;
      const rng = pending.fairness ? createProvablyFairRng(pending.fairness) : undefined;
      const outcome = playInstantOutcome(pending.game, pending.params, amount, rng);
      const rawPayout = outcome.payout ?? 0;
      const taxed = applyWinTax(amount, rawPayout);
      const payout = taxed.payout;
      const profit = taxed.profit;
      outcome.payout = payout;
      outcome.profit = profit;
      wallet.balance += payout;
      wallet.totalWagered += amount;
      wallet.totalWon += Math.max(profit, 0);
      wallet.netProfit = (wallet.netProfit ?? 0) + profit;
      wallet.gamesPlayed += 1;
      if (profit > 0) {
        wallet.wins += 1;
      }
      return { ...outcome, payout, profit };
    });

    if (result.insufficient) {
      if (roomUse?.created) {
        await rooms.closeRoom(roomUse.room, 'Not enough Robux', 0);
      }
      pendingBets.delete(gameId);
      await editInsufficient(interaction, charge, wallet.balance);
      return;
    }

    pendingBets.delete(gameId);
    await editPanel(
      interaction,
      gameStartedPanel({
        channelId: channel.id,
        gameName: pending.label,
        amount,
        fee,
        room: roomUse?.room ?? null,
      }),
    );
    const presentation = instantGamePresentation(pending, result, wallet.balance);
    await postInstantGame(channel, presentation);
    if (roomUse) {
      await rooms.completeGame(roomUse.room.channelId);
    }
  }

  async function handleBetButton(interaction) {
    const [, action, gameId] = interaction.customId.split(':');
    const pending = pendingBets.get(gameId);
    if (!pending) {
      await replyEphemeral(
        interaction,
        errorPanel('Bet Not Active', 'This bet has ended or is no longer available.'),
      );
      return;
    }
    if (interaction.user.id !== pending.userId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Bet', `Only <@${pending.userId}> can confirm this bet.`),
      );
      return;
    }
    if (pending.expiresAt <= Date.now()) {
      pendingBets.delete(gameId);
      await interaction.deferUpdate();
      await editPanel(interaction, betExpiredPanel());
      return;
    }
    if (action === 'cancel') {
      pendingBets.delete(gameId);
      await interaction.deferUpdate();
      await editPanel(interaction, betCancelPanel());
      return;
    }
    if (action === 'room') {
      if (pending.settling) {
        await replyEphemeral(
          interaction,
          errorPanel('Bet In Progress', 'This bet is already starting. Please wait a moment.'),
        );
        return;
      }
      const nextUseRoom = !pending.useRoom;
      if (nextUseRoom) {
        const preview = await roomPreview(pending.guildId, pending.userId, pending.amount);
        const needed = pending.amount + (preview.room ? 0 : preview.fee);
        const wallet = await store.getWallet(pending.guildId, pending.userId);
        if (wallet.balance < needed) {
          await replyEphemeral(
            interaction,
            errorPanel(
              'Not Enough Robux',
              `A private room for this bet needs **${formatRobux(needed)}**, but your wallet has ` +
                `**${formatRobux(wallet.balance)}**.\n\nTurn the room off to play in this channel, or check your balance with \`/wallet\`.`,
            ),
          );
          return;
        }
      }
      pending.useRoom = nextUseRoom;
      await interaction.deferUpdate();
      await renderBetConfirmation(interaction, pending);
      return;
    }
    if (action !== 'confirm') {
      await replyEphemeral(
        interaction,
        errorPanel('Unknown Action', 'This bet action is not available.'),
      );
      return;
    }
    if (pending.settling) {
      await replyEphemeral(
        interaction,
        errorPanel('Bet In Progress', 'This bet is already starting. Please wait a moment.'),
      );
      return;
    }

    pending.settling = true;
    await interaction.deferUpdate();
    try {
      await executeConfirmedBet(interaction, pending);
    } catch (error) {
      pending.settling = false;
      pendingBets.delete(gameId);
      throw error;
    }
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

    await startBetConfirmation(interaction, {
      game: 'coinflip',
      label: 'Coinflip',
      amount,
      params: { choice },
      fields: [{ label: 'Your pick', value: `**${capitalize(choice)}**` }],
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

    await startBetConfirmation(interaction, {
      game: 'limbo',
      label: 'Limbo',
      amount,
      params: { target },
      fields: [{ label: 'Target', value: `**${formatMultiplier(target)}**` }],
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

    await startBetConfirmation(interaction, {
      game: 'dice',
      label: 'Dice',
      amount,
      params: { guess },
      fields: [{ label: 'Your pick', value: `**${guess}**` }],
    });
  }

  async function handleSlots(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }

    await startBetConfirmation(interaction, {
      game: 'slots',
      label: 'Slots',
      amount,
    });
  }

  async function handleBlackjack(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorPanel('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }

    await startBetConfirmation(interaction, {
      game: 'blackjack',
      label: 'Blackjack',
      amount,
    });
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
      void dropGame(gameId);
      await interaction.deferUpdate();
      await interaction.editReply({
        components: [expiredGamePanel('Blackjack', session.fairness ?? null)],
        flags: V2_FLAG,
      });
      await recordExpiredLoss(session);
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
      const taxed = applyWinTax(session.amount, session.state.payout);
      session.state.payout = taxed.payout;
      session.state.profit = taxed.profit;
      const wallet = await creditPayout(
        session.guildId,
        session.userId,
        session.state.payout,
        session.state.profit,
      );
      blackjackGames.delete(gameId);
      void dropGame(gameId);
      await interaction.editReply({
        components: [blackjackFinalPanel(session, wallet.balance)],
        flags: V2_FLAG,
      });
      await finishInteractiveRoom(session);
      return;
    }

    await interaction.editReply({ components: [blackjackActivePanel(session)], flags: V2_FLAG });
    void persistGame('blackjack', session);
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

    await startBetConfirmation(interaction, {
      game: 'mines',
      label: 'Mines',
      amount,
      params: { mineCount },
      fields: [{ label: 'Mines', value: `**${mineCount}**` }],
    });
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
      void dropGame(gameId);
      await interaction.deferUpdate();
      await interaction.editReply({
        components: [expiredGamePanel('Mines', session.fairness ?? null)],
        flags: V2_FLAG,
      });
      await recordExpiredLoss(session);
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
        void dropGame(gameId);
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
        await finishInteractiveRoom(session);
        return;
      }

      session.revealed.push(index);
      await interaction.deferUpdate();
      await interaction.editReply({ components: [minesActivePanelFor(session)], flags: V2_FLAG });
      void persistGame('mines', session);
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
      const { multiplier, payout: rawPayout, profit: rawProfit } = resolveMinesCashout(
        session.amount,
        session.mineCount,
        session.revealed.length,
      );
      const taxed = applyWinTax(session.amount, rawPayout);
      const payout = taxed.payout;
      const profit = taxed.profit;
      await interaction.deferUpdate();
      const wallet = await creditPayout(session.guildId, session.userId, payout, profit);
      minesGames.delete(gameId);
      void dropGame(gameId);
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
      await finishInteractiveRoom(session);
      return;
    }

    await replyEphemeral(
      interaction,
      errorPanel('Unknown Action', 'This game action is not available.'),
    );
  }

  async function processDepositAmount(interaction, ownerId, amount, deferred) {
    if (!Number.isSafeInteger(amount) || amount < 1) {
      const panel = errorPanel('Invalid Amount', 'Enter a whole Robux amount of at least 1.');
      if (deferred) {
        await interaction.editReply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      } else {
        await interaction.reply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      }
      return;
    }
    if (!deposits) {
      const panel = depositSoonPanel(amount);
      if (deferred) {
        await interaction.editReply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      } else {
        await interaction.reply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      }
      return;
    }
    try {
      const state = await deposits.createRequest(interaction.guild, interaction.channel, interaction.user, amount);
      const panel = basePanel({
        title: 'Deposit Requested',
        quote: [
          `Your deposit request for **${formatRobux(amount)}** was sent to the admin channel.`,
          'An admin will send a gamepass link for you to pay.',
        ],
      });
      if (deferred) {
        await interaction.editReply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      } else {
        await interaction.reply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      }
      try {
        await interaction.user.send(`Deposit ticket opened. Your request for ${formatRobux(amount)} was submitted.`);
      } catch {
        // Ignore DM failures.
      }
      return state;
    } catch (error) {
      logger.warn(`[interactions] Deposit request failed: ${error.message}`);
      const panel = errorPanel('Deposit Failed', 'Could not create the deposit request. Please try again.');
      if (deferred) {
        await interaction.editReply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      } else {
        await interaction.reply({ components: [panel], flags: V2_EPHEMERAL_FLAGS });
      }
    }
  }

  async function handleDepositSelect(interaction) {
    const ownerId = interaction.customId.split(':')[1] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(interaction, ticketPrivatePanel(ownerId));
      return;
    }

    const value = interaction.values[0];
    if (value === 'custom') {
      const modal = new ModalBuilder()
        .setCustomId(`deposit:custommodal:${ownerId}`)
        .setTitle('Deposit Amount')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel('Robux amount')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(12),
          ),
        );
      await interaction.showModal(modal);
      return;
    }

    const amount = Number(value);
    if (!DEPOSIT_AMOUNTS.includes(amount)) {
      await replyEphemeral(
        interaction,
        errorPanel('Invalid Amount', 'Pick one of the Robux amounts from the menu.'),
      );
      return;
    }

    await processDepositAmount(interaction, ownerId, amount, false);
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

  async function handleRoomBuy(interaction) {
    const ownerId = interaction.customId.split(':')[2] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Room', `Only <@${ownerId}> can manage this room.`),
      );
      return;
    }
    const plan = findRoomPlan(interaction.values[0]);
    if (!plan) {
      await replyEphemeral(interaction, errorPanel('Invalid Plan', 'Pick a room plan from the menu.'));
      return;
    }

    await interaction.deferUpdate();
    const owned = await rooms.findOwnedRoom(interaction.guildId, ownerId);
    if (owned) {
      await editPanel(
        interaction,
        roomManagePanel({ room: owned, ownerId, notice: 'You already own an active room.' }),
      );
      return;
    }

    const { wallet, result } = await store.updateWallet(interaction.guildId, ownerId, (wallet) => {
      if (wallet.balance < plan.price) {
        return { insufficient: true };
      }
      wallet.balance -= plan.price;
      return { insufficient: false };
    });
    if (result.insufficient) {
      await editPanel(
        interaction,
        errorPanel(
          'Not Enough Robux',
          `This room plan needs **${formatRobux(plan.price)}**, but your wallet has ` +
            `**${formatRobux(wallet.balance)}**.\n\nCheck your balance with \`/wallet\`.`,
        ),
      );
      return;
    }

    let room;
    try {
      room = await rooms.buyRoom(interaction.guild, interaction.user, plan.key);
    } catch (error) {
      logger.warn(`[rooms] Could not create room: ${error.message}`);
      await store.updateWallet(interaction.guildId, ownerId, (wallet) => {
        wallet.balance += plan.price;
      });
      await editPanel(
        interaction,
        errorPanel(
          'Room Unavailable',
          'The private room could not be opened. Your Robux was refunded.',
        ),
      );
      return;
    }

    await editPanel(
      interaction,
      roomManagePanel({
        room,
        ownerId,
        notice: `Room purchased · ${plan.label} for **${formatRobux(plan.price)}**.`,
      }),
    );
  }

  async function handleRoomManage(interaction) {
    const ownerId = interaction.customId.split(':')[2] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Room', `Only <@${ownerId}> can manage this room.`),
      );
      return;
    }
    const action = interaction.values[0];
    await interaction.deferUpdate();
    const room = await rooms.findOwnedRoom(interaction.guildId, ownerId);
    if (!room) {
      await editPanel(
        interaction,
        roomBuyPanel({ userId: ownerId, notice: 'You do not own an active room.' }),
      );
      return;
    }

    if (action === 'add') {
      await editPanel(interaction, roomAddMemberPanel({ room, ownerId }));
      return;
    }
    if (action === 'remove') {
      const ids = rooms.membersOf(room);
      if (ids.length === 0) {
        await editPanel(
          interaction,
          roomManagePanel({ room, ownerId, notice: 'No friends are in your room yet.' }),
        );
        return;
      }
      const members = await resolveMemberNames(interaction.guild, ids);
      await editPanel(interaction, roomRemoveMemberPanel({ room, ownerId, members }));
      return;
    }
    if (action === 'close') {
      await rooms.closeRoom(room, 'Room closed by owner');
      await editPanel(interaction, roomClosedPanel());
      return;
    }

    await editPanel(
      interaction,
      errorPanel('Unknown Action', 'This room action is not available.'),
    );
  }

  async function handleRoomAddUser(interaction) {
    const ownerId = interaction.customId.split(':')[2] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Room', `Only <@${ownerId}> can manage this room.`),
      );
      return;
    }
    const targetId = interaction.values[0] ?? '';
    await interaction.deferUpdate();
    const room = await rooms.findOwnedRoom(interaction.guildId, ownerId);
    if (!room) {
      await editPanel(
        interaction,
        roomBuyPanel({ userId: ownerId, notice: 'You do not own an active room.' }),
      );
      return;
    }

    const selfId = interaction.client?.user?.id ?? config?.clientId;
    if (!SNOWFLAKE.test(targetId) || targetId === ownerId || targetId === selfId) {
      await editPanel(
        interaction,
        roomManagePanel({ room, ownerId, notice: 'That member cannot be added to your room.' }),
      );
      return;
    }
    if (room.members.has(targetId)) {
      await editPanel(
        interaction,
        roomManagePanel({ room, ownerId, notice: `<@${targetId}> is already in your room.` }),
      );
      return;
    }
    if (room.members.size >= MAX_ROOM_MEMBERS) {
      await editPanel(
        interaction,
        roomManagePanel({
          room,
          ownerId,
          notice: `Your room already has the maximum of **${MAX_ROOM_MEMBERS}** friends.`,
        }),
      );
      return;
    }

    await rooms.addMember(room, targetId);
    await editPanel(
      interaction,
      roomManagePanel({ room, ownerId, notice: `<@${targetId}> was added to your room.` }),
    );
  }

  async function handleRoomRemovePick(interaction) {
    const ownerId = interaction.customId.split(':')[2] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Room', `Only <@${ownerId}> can manage this room.`),
      );
      return;
    }
    const targetId = interaction.values[0] ?? '';
    await interaction.deferUpdate();
    const room = await rooms.findOwnedRoom(interaction.guildId, ownerId);
    if (!room) {
      await editPanel(
        interaction,
        roomBuyPanel({ userId: ownerId, notice: 'You do not own an active room.' }),
      );
      return;
    }
    if (!room.members.has(targetId)) {
      await editPanel(
        interaction,
        roomManagePanel({ room, ownerId, notice: 'That member is not in your room.' }),
      );
      return;
    }
    await rooms.removeMember(room, targetId);
    await editPanel(
      interaction,
      roomManagePanel({ room, ownerId, notice: `<@${targetId}> was removed from your room.` }),
    );
  }

  async function handleRoomBack(interaction) {
    const ownerId = interaction.customId.split(':')[2] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(
        interaction,
        errorPanel('Not Your Room', `Only <@${ownerId}> can manage this room.`),
      );
      return;
    }
    await interaction.deferUpdate();
    await showRoomHome(interaction, interaction.user);
  }

  async function handleTransfer(interaction) {
    await interaction.deferReply();
    const amount = interaction.options.getInteger('amount', true);
    const target = interaction.options.getUser('user', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await editPanel(interaction, errorPanel('Invalid Amount', 'Choose a valid Robux amount.'));
      return;
    }
    const selfId = interaction.user.id;
    const botId = interaction.client?.user?.id ?? config?.clientId;
    if (target.id === selfId) {
      await editPanel(
        interaction,
        errorPanel('Invalid Transfer', 'You cannot transfer Robux to yourself.'),
      );
      return;
    }
    if (target.bot || target.id === botId) {
      await editPanel(
        interaction,
        errorPanel('Invalid Transfer', 'You cannot transfer Robux to a bot.'),
      );
      return;
    }
    const member = await interaction.guild.members.fetch(target.id).catch(() => null);
    if (!member) {
      await editPanel(
        interaction,
        errorPanel(
          'Member Not Found',
          'You can only transfer Robux to a member of this server.',
        ),
      );
      return;
    }

    const { wallet, result } = await store.updateWallet(interaction.guildId, selfId, (wallet) => {
      if (wallet.balance < amount) {
        return { insufficient: true };
      }
      wallet.balance -= amount;
      return { insufficient: false };
    });
    if (result.insufficient) {
      await editPanel(
        interaction,
        errorPanel(
          'Not Enough Robux',
          `You cannot send **${formatRobux(amount)}** because your wallet has only ` +
            `**${formatRobux(wallet.balance)}**.`,
        ),
      );
      return;
    }

    try {
      await store.updateWallet(interaction.guildId, target.id, (wallet) => {
        wallet.balance += amount;
      });
    } catch (error) {
      await store.updateWallet(interaction.guildId, selfId, (wallet) => {
        wallet.balance += amount;
      });
      throw error;
    }

    await editPanel(
      interaction,
      transferPanel({
        senderId: selfId,
        recipientId: target.id,
        amount,
        balance: wallet.balance,
      }),
    );
  }

  async function handleFair(interaction) {
    await interaction.deferReply();
    const rawSeed = interaction.options.getString('seed');
    let wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    let notice = null;
    if (rawSeed !== null && rawSeed !== undefined) {
      const seed = String(rawSeed).trim();
      if (!seed || seed.length > MAX_CLIENT_SEED_LENGTH) {
        await editPanel(
          interaction,
          errorPanel(
            'Invalid Seed',
            `Choose a client seed from 1 to ${MAX_CLIENT_SEED_LENGTH} characters.`,
          ),
        );
        return;
      }
      const updated = await store.updateWallet(
        interaction.guildId,
        interaction.user.id,
        (walletState) => {
          walletState.clientSeed = seed;
        },
      );
      wallet = updated.wallet;
      notice = `Client seed saved. New bets will use \`${seed}\`.`;
    }
    await editPanel(
      interaction,
      fairPanel({ clientSeed: normalizeClientSeed(wallet.clientSeed), notice }),
    );
  }

  async function handleFairButton(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    await interaction.editReply({
      components: [fairPanel({ clientSeed: normalizeClientSeed(wallet.clientSeed) })],
      flags: V2_EPHEMERAL_FLAGS,
    });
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
      case 'account':
        await handleAccount(interaction);
        break;
      case 'deposit':
        await handleDeposit(interaction);
        break;
      case 'room':
        await handleRoom(interaction);
        break;
      case 'fair':
        await handleFair(interaction);
        break;
      case 'transfer':
        await handleTransfer(interaction);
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

  const handleInteraction = async function handleInteraction(interaction) {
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
      } else if (interaction.isButton() && interaction.customId === 'fair:show') {
        await handleFairButton(interaction);
      } else if (interaction.isButton() && interaction.customId.startsWith('bet:')) {
        await handleBetButton(interaction);
      } else if (interaction.isButton() && interaction.customId === 'wallet:deposit') {
        await handleWalletDeposit(interaction);
      } else if (interaction.isButton() && interaction.customId === 'wallet:room') {
        await handleWalletRoom(interaction);
      } else if (interaction.isButton() && interaction.customId === 'account:wallet') {
        await handleAccountWallet(interaction);
      } else if (interaction.isButton() && interaction.customId === 'account:deposit') {
        await handleWalletDeposit(interaction);
      } else if (interaction.isButton() && interaction.customId === 'account:room') {
        await handleWalletRoom(interaction);
      } else if (interaction.isButton() && interaction.customId.startsWith('room:back:')) {
        await handleRoomBack(interaction);
      } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('room:buy:')) {
        await handleRoomBuy(interaction);
      } else if (
        interaction.isStringSelectMenu() &&
        interaction.customId.startsWith('room:manage:')
      ) {
        await handleRoomManage(interaction);
      } else if (
        interaction.isStringSelectMenu() &&
        interaction.customId.startsWith('room:removepick:')
      ) {
        await handleRoomRemovePick(interaction);
      } else if (
        typeof interaction.isUserSelectMenu === 'function' &&
        interaction.isUserSelectMenu() &&
        interaction.customId.startsWith('room:adduser:')
      ) {
        await handleRoomAddUser(interaction);
      } else if (interaction.isModalSubmit && interaction.isModalSubmit()) {
        const cid = interaction.customId ?? '';
        if (cid.startsWith('deposit:custommodal:')) {
          const ownerId = cid.split(':')[2] ?? '';
          if (interaction.user.id !== ownerId) {
            await replyEphemeral(interaction, ticketPrivatePanel(ownerId));
            return;
          }
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const raw = interaction.fields.getTextInputValue('amount');
          const amount = Number(String(raw).trim());
          await processDepositAmount(interaction, ownerId, amount, true);
        } else if (cid.startsWith('deposit:paidmodal:')) {
          const requestId = cid.split(':')[2] ?? '';
          const state = deposits ? deposits.get(requestId) : null;
          if (!state || interaction.user.id !== state.userId) {
            await replyEphemeral(interaction, errorPanel('Not Your Request', 'Only the depositor can confirm payment.'));
            return;
          }
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const transaction = interaction.fields.getTextInputValue('transaction');
          try {
            await deposits.markPaid(requestId, interaction.user, transaction);
            await interaction.editReply({
              components: [basePanel({ title: 'Payment Submitted', quote: ['Your payment is being verified by an admin.'] })],
              flags: V2_EPHEMERAL_FLAGS,
            });
          } catch (error) {
            logger.warn(`[interactions] markPaid failed: ${error.message}`);
            await interaction.editReply({
              components: [errorPanel('Failed', 'Could not submit payment. Please try again.')],
              flags: V2_EPHEMERAL_FLAGS,
            });
          }
        } else if (cid.startsWith('deposit:linkmodal:')) {
          const requestId = cid.split(':')[2] ?? '';
          if (!isAdmin(interaction, config.staffRoleId)) {
            await replyEphemeral(interaction, errorPanel('Not Allowed', 'Only staff can send a gamepass link.'));
            return;
          }
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const link = interaction.fields.getTextInputValue('link');
          try {
            await deposits.sendGamepassLink(requestId, link, interaction.user);
            await interaction.editReply({
              components: [basePanel({ title: 'Link Sent', quote: ['The gamepass link was sent to the deposit ticket.'] })],
              flags: V2_EPHEMERAL_FLAGS,
            });
          } catch (error) {
            logger.warn(`[interactions] Send link failed: ${error.message}`);
            await interaction.editReply({
              components: [errorPanel('Failed', 'Could not send the gamepass link.')],
              flags: V2_EPHEMERAL_FLAGS,
            });
          }
        }
      } else if (interaction.isButton() && interaction.customId.startsWith('deposit:')) {
        const cid = interaction.customId;
        const parts = cid.split(':');
        const action = parts[1];
        const requestId = parts[2];
        const state = deposits ? deposits.get(requestId) : null;

        if (action === 'sendlink') {
          if (!isAdmin(interaction, config.staffRoleId)) {
            await replyEphemeral(interaction, errorPanel('Not Allowed', 'Only staff can send a gamepass link.'));
            return;
          }
          const modal = new ModalBuilder()
            .setCustomId(`deposit:linkmodal:${requestId}`)
            .setTitle('Send Gamepass Link')
            .addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId('link')
                  .setLabel('Gamepass link')
                  .setStyle(TextInputStyle.Short)
                  .setRequired(true),
              ),
            );
          await interaction.showModal(modal);
          return;
        }

        if (action === 'paid') {
          if (!state || interaction.user.id !== state.userId) {
            await replyEphemeral(interaction, errorPanel('Not Your Request', 'Only the depositor can confirm payment.'));
            return;
          }
          const modal = new ModalBuilder()
            .setCustomId(`deposit:paidmodal:${requestId}`)
            .setTitle('Confirm Payment')
            .addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId('transaction')
                  .setLabel('Roblox transaction ID or username')
                  .setStyle(TextInputStyle.Short)
                  .setRequired(true)
                  .setMaxLength(100),
              ),
            );
          await interaction.showModal(modal);
          return;
        }

        if (action === 'approve') {
          if (!isAdmin(interaction, config.staffRoleId)) {
            await replyEphemeral(interaction, errorPanel('Not Allowed', 'Only staff can approve deposits.'));
            return;
          }
          await interaction.deferUpdate();
          try {
            const updated = await deposits.approve(requestId, interaction.user);
            await editPanel(
              interaction,
              depositRequestPanel({
                requestId: updated.id,
                reference: updated.reference,
                userId: updated.userId,
                amount: updated.amount,
                status: updated.status,
                gamepassLink: updated.gamepassLink,
                transactionId: updated.transactionId,
              }),
            );
            await interaction.followUp({
              components: [basePanel({ title: 'Deposit Approved', quote: ['The deposit request was approved and the wallet was credited.'] })],
              flags: V2_EPHEMERAL_FLAGS,
            });
          } catch (error) {
            logger.warn(`[interactions] approve failed: ${error.message}`);
            await interaction.followUp({
              components: [errorPanel('Approval Failed', error.message || 'Could not approve this deposit.')],
              flags: V2_EPHEMERAL_FLAGS,
            });
          }
          return;
        }

        if (action === 'decline') {
          if (!isAdmin(interaction, config.staffRoleId)) {
            await replyEphemeral(interaction, errorPanel('Not Allowed', 'Only staff can decline deposits.'));
            return;
          }
          await interaction.deferUpdate();
          try {
            const updated = await deposits.decline(requestId, interaction.user);
            await editPanel(
              interaction,
              depositRequestPanel({
                requestId: updated.id,
                reference: updated.reference,
                userId: updated.userId,
                amount: updated.amount,
                status: updated.status,
                gamepassLink: updated.gamepassLink,
                transactionId: updated.transactionId,
              }),
            );
            await interaction.followUp({
              components: [basePanel({ title: 'Deposit Declined', quote: ['The deposit request was declined. The depositor can try again.'] })],
              flags: V2_EPHEMERAL_FLAGS,
            });
          } catch (error) {
            logger.warn(`[interactions] decline failed: ${error.message}`);
            await interaction.followUp({
              components: [errorPanel('Decline Failed', error.message || 'Could not decline this deposit.')],
              flags: V2_EPHEMERAL_FLAGS,
            });
          }
          return;
        }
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

  handleInteraction.restoreGames = async function restoreGames() {
    if (typeof store?.listGames !== 'function') return;
    try {
      const games = await store.listGames();
      const now = Date.now();
      for (const game of games) {
        if (!game || !game.gameId) continue;
        if (game.expiresAt <= now) {
          if (typeof store.updateWallet === 'function' && game.guildId && game.userId) {
            try {
              await store.updateWallet(game.guildId, game.userId, (wallet) => {
                wallet.netProfit = (wallet.netProfit ?? 0) - (game.state?.amount ?? 0);
              });
            } catch {
              // best effort
            }
          }
          await dropGame(game.gameId);
          continue;
        }
        const session = { ...(game.state || {}) };
        if (game.gameType === 'mines' && Array.isArray(session.mines)) {
          session.mines = new Set(session.mines);
        }
        if (game.gameType === 'mines' && Array.isArray(session.revealed)) {
          session.revealed = [...session.revealed];
        }
        session.gameId = game.gameId;
        session.guildId = game.guildId;
        session.userId = game.userId;
        session.expiresAt = game.expiresAt;
        session.roomId = game.roomId ?? null;
        session.settling = session.settling ?? false;
        if (game.gameType === 'blackjack') {
          blackjackGames.set(game.gameId, session);
        } else if (game.gameType === 'mines') {
          minesGames.set(game.gameId, session);
        }
      }
    } catch (error) {
      logger?.warn?.(`[games] Restore failed: ${error?.message ?? error}`);
    }
  };

  return handleInteraction;
}
