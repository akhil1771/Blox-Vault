import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  DEPOSIT_AMOUNTS,
  depositExistingEmbed,
  depositOpenedEmbed,
  depositSoonEmbed,
  errorEmbed,
  formatRobux,
  gameResultEmbed,
  ticketClosedEmbed,
  ticketPrivateEmbed,
  walletEmbed,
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
  slotEmoji,
} from './games.js';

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
    return `🎉 You won **${formatRobux(profit)}** in profit!`;
  }
  if (payout === amount) {
    return '🤝 Push. Your bet was returned.';
  }
  return `💔 You lost **${formatRobux(amount)}**.`;
}

function slotsLine(outcome) {
  if (outcome.outcome === 'win') {
    return `🎉 **Three of a kind!** You hit a **${outcome.multiplier}×** payout.`;
  }
  if (outcome.outcome === 'push') {
    return '🤝 **Two matching symbols.** Your bet was returned.';
  }
  return '💔 **No match.** Better luck next time.';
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
  async function replyEphemeral(interaction, embed) {
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  async function replyWithError(interaction) {
    if (!interaction.isRepliable()) {
      return;
    }
    const embeds = [
      errorEmbed('Something Went Wrong', 'The action could not be completed. Please try again.'),
    ];
    try {
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ embeds });
      } else if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ embeds, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ embeds, flags: MessageFlags.Ephemeral });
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
        embeds: [
          errorEmbed(
            'Not Enough Robux',
            `This bet needs **${formatRobux(amount)}**, but your wallet has ` +
              `**${formatRobux(wallet.balance)}**.\n\nCheck your balance with \`/wallet\`.`,
          ),
        ],
      });
      return;
    }

    await interaction.editReply({ embeds: [build(result, wallet, amount)] });
  }

  async function handleWallet(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const wallet = await store.getWallet(interaction.guildId, interaction.user.id);
    await interaction.editReply({ embeds: [walletEmbed(wallet)] });
  }

  async function handleDeposit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ticket = await tickets.openTicket(interaction.guild, interaction.user);
    const embed = ticket.existing
      ? depositExistingEmbed(ticket.channel.id, ticket.expiresAt)
      : depositOpenedEmbed(ticket.channel.id, ticket.expiresAt);
    await interaction.editReply({ embeds: [embed] });
  }

  async function handleCoinflip(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const choice = interaction.options.getString('choice', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorEmbed('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!['heads', 'tails'].includes(choice)) {
      await replyEphemeral(interaction, errorEmbed('Invalid Choice', 'Pick heads or tails.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => {
        const result = flipCoin();
        return resolveCoinflip(amount, choice, result);
      },
      build: (outcome, wallet) =>
        gameResultEmbed({
          title: '🪙 Coinflip',
          description:
            `The coin landed on **${capitalize(outcome.result)}**.\n\n` +
            outcomeLine(outcome.profit, amount, outcome.payout),
          amount,
          fields: [
            { name: '🎯 Your Pick', value: capitalize(choice), inline: true },
            { name: '🪙 Result', value: capitalize(outcome.result), inline: true },
          ],
          payout: outcome.payout,
          balance: wallet.balance,
        }),
    });
  }

  async function handleLimbo(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const target = Math.round((interaction.options.getNumber('target') ?? 2) * 100) / 100;

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorEmbed('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!Number.isFinite(target) || target < LIMBO_MIN_TARGET || target > LIMBO_MAX_TARGET) {
      await replyEphemeral(
        interaction,
        errorEmbed('Invalid Target', 'The target must be between **1.01×** and **100×**.'),
      );
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveLimbo(amount, target, rollLimbo()),
      build: (outcome, wallet) =>
        gameResultEmbed({
          title: '📈 Limbo',
          description:
            `You aimed for **${formatMultiplier(target)}** and rolled ` +
            `**${formatMultiplier(outcome.result)}**.\n\n` +
            outcomeLine(outcome.profit, amount, outcome.payout),
          amount,
          fields: [
            { name: '🎯 Target', value: formatMultiplier(target), inline: true },
            { name: '📈 Rolled', value: formatMultiplier(outcome.result), inline: true },
          ],
          payout: outcome.payout,
          balance: wallet.balance,
        }),
    });
  }

  async function handleDice(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const guess = interaction.options.getInteger('guess', true);

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorEmbed('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }
    if (!Number.isInteger(guess) || guess < 1 || guess > 6) {
      await replyEphemeral(interaction, errorEmbed('Invalid Guess', 'Pick a number from 1 to 6.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveDice(amount, guess, rollDice()),
      build: (outcome, wallet) =>
        gameResultEmbed({
          title: '🎲 Dice',
          description:
            `You picked **${guess}** and rolled **🎲 ${outcome.result}**.\n\n` +
            outcomeLine(outcome.profit, amount, outcome.payout),
          amount,
          fields: [
            { name: '🎯 Your Pick', value: `${guess}`, inline: true },
            { name: '🎲 Rolled', value: `🎲 ${outcome.result}`, inline: true },
          ],
          payout: outcome.payout,
          balance: wallet.balance,
        }),
    });
  }

  async function handleSlots(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BET) {
      await replyEphemeral(interaction, errorEmbed('Invalid Bet', 'Choose a valid Robux amount.'));
      return;
    }

    await runGame(interaction, {
      amount,
      play: () => resolveSlots(amount, rollSlots()),
      build: (outcome, wallet) => {
        const reels = outcome.reels.map(slotEmoji).join('  |  ');
        const resultLabel =
          outcome.outcome === 'win' ? '🏆 Win' : outcome.outcome === 'push' ? '🤝 Push' : '💔 Loss';
        return gameResultEmbed({
          title: '🎰 Slots',
          description: `${reels}\n\n${slotsLine(outcome)}`,
          amount,
          fields: [
            { name: '✖️ Multiplier', value: `${outcome.multiplier}×`, inline: true },
            { name: '🎯 Outcome', value: resultLabel, inline: true },
          ],
          payout: outcome.payout,
          balance: wallet.balance,
        });
      },
    });
  }

  async function handleDepositSelect(interaction) {
    const ownerId = interaction.customId.split(':')[1] ?? '';
    if (interaction.user.id !== ownerId) {
      await replyEphemeral(interaction, ticketPrivateEmbed(ownerId));
      return;
    }

    const amount = Number(interaction.values[0]);
    if (!DEPOSIT_AMOUNTS.includes(amount)) {
      await replyEphemeral(
        interaction,
        errorEmbed('Invalid Amount', 'Pick one of the Robux amounts from the menu.'),
      );
      return;
    }

    await replyEphemeral(interaction, depositSoonEmbed(amount));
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
        errorEmbed(
          'Cannot Close Ticket',
          'Only the ticket owner or a staff member can close this ticket.',
        ),
      );
      return;
    }

    await replyEphemeral(interaction, ticketClosedEmbed());
    tickets.closeLater(interaction.channelId);
  }

  async function handleChatInputCommand(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await replyEphemeral(
        interaction,
        errorEmbed('Server Only', 'Use this command inside a server.'),
      );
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
          errorEmbed('Unknown Command', 'This command is not available.'),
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
