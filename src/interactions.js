import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  DEPOSIT_AMOUNTS,
  depositExistingPanel,
  depositOpenedPanel,
  depositSoonPanel,
  errorPanel,
  formatRobux,
  gameResultPanel,
  ticketClosedPanel,
  ticketPrivatePanel,
  walletPanel,
} from './ui.js';
import {
  LIMBO_MAX_TARGET,
  LIMBO_MIN_TARGET,
  MAX_BET,
  flipCoin,
  resolveCoinflip,
  resolveDice,
  resolveLimbo,
  resolveSlots,
  rollDice,
  rollLimbo,
  rollSlots,
  slotLabel,
} from './games.js';

const V2_FLAG = MessageFlags.IsComponentsV2;
const V2_EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

function capitalize(text) {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function formatMultiplier(value) {
  return `${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}×`;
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

export function createInteractionHandler({ store, tickets, config, logger = console }) {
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

  async function runGame(interaction, { amount, play, build }) {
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
      await interaction.editReply({
        components: [
          errorPanel(
            'Not Enough Robux',
            `This bet needs **${formatRobux(amount)}**, but your wallet has ` +
              `**${formatRobux(wallet.balance)}**.\n\nCheck your balance with \`/wallet\`.`,
          ),
        ],
        flags: V2_FLAG,
      });
      return;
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
        });
      },
    });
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
