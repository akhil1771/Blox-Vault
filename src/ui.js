import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';

export const BRAND_COLOR = 0x8b5cf6;
export const BRAND_FOOTER = 'Blox Vault • Robux Wallet & Games';
export const DEPOSIT_AMOUNTS = [100, 250, 500, 1000, 2500, 5000, 10_000];

export function formatRobux(amount) {
  const value = Math.trunc(Number(amount) || 0);
  return `R$ ${value.toLocaleString('en-US')}`;
}

export function baseEmbed() {
  return new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setFooter({ text: BRAND_FOOTER })
    .setTimestamp();
}

export function errorEmbed(title, description) {
  return baseEmbed().setTitle(`⚠️ ${title}`).setDescription(description);
}

export function walletEmbed(wallet) {
  const winRate =
    wallet.gamesPlayed > 0
      ? `${((wallet.wins / wallet.gamesPlayed) * 100).toFixed(1)}%`
      : '—';

  return baseEmbed()
    .setTitle('💜 Your Wallet')
    .setDescription('Your Robux balance and lifetime game stats.')
    .addFields(
      { name: '💰 Balance', value: `**${formatRobux(wallet.balance)}**`, inline: true },
      {
        name: '🎮 Games Played',
        value: `**${wallet.gamesPlayed.toLocaleString('en-US')}**`,
        inline: true,
      },
      { name: '🏆 Wins', value: `**${wallet.wins.toLocaleString('en-US')}**`, inline: true },
      { name: '📊 Win Rate', value: `**${winRate}**`, inline: true },
      { name: '🎯 Total Wagered', value: formatRobux(wallet.totalWagered), inline: true },
      { name: '✨ Total Winnings', value: formatRobux(wallet.totalWon), inline: true },
    );
}

export function gameResultEmbed({ title, description, amount, fields, payout, balance }) {
  return baseEmbed()
    .setTitle(title)
    .setDescription(description)
    .addFields(
      { name: '💵 Bet', value: formatRobux(amount), inline: true },
      ...fields,
      { name: '💸 Payout', value: formatRobux(payout), inline: true },
      { name: '💰 New Balance', value: `**${formatRobux(balance)}**`, inline: true },
    );
}

export function depositTicketEmbed({ ownerId, expiresAt }) {
  const unix = Math.floor(expiresAt / 1000);
  return baseEmbed()
    .setTitle('💜 Robux Deposit')
    .setDescription(
      `Welcome, <@${ownerId}>! This is your private deposit ticket.\n\n` +
        'Choose the Robux amount you want to deposit from the menu below.',
    )
    .addFields(
      { name: '💳 Deposit Status', value: '🟣 **Coming Soon**', inline: true },
      { name: '🔒 Access', value: 'Only you can pick an amount', inline: true },
      { name: '⏳ Ticket Closes', value: `<t:${unix}:R>`, inline: true },
    );
}

export function depositSelectRow(ownerId) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`deposit_amount:${ownerId}`)
    .setPlaceholder('Choose a Robux amount')
    .addOptions(
      DEPOSIT_AMOUNTS.map((amount) => ({
        label: `${amount.toLocaleString('en-US')} Robux`,
        value: String(amount),
        description: `Deposit ${formatRobux(amount)} in Robux`,
        emoji: '💎',
      })),
    );

  return new ActionRowBuilder().addComponents(menu);
}

export function ticketCloseRow(ownerId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`ticket_close:${ownerId}`)
      .setLabel('Close Ticket')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger),
  );
}

export function depositOpenedEmbed(channelId, expiresAt) {
  const unix = Math.floor(expiresAt / 1000);
  return baseEmbed()
    .setTitle('💜 Deposit Ticket Opened')
    .setDescription(
      `Your private ticket is ready: <#${channelId}>\n\n` +
        'Open the channel and pick a Robux amount from the menu.',
    )
    .addFields({ name: '⏳ Ticket Closes', value: `<t:${unix}:R>`, inline: true });
}

export function depositExistingEmbed(channelId, expiresAt) {
  const unix = Math.floor(expiresAt / 1000);
  return baseEmbed()
    .setTitle('💜 Deposit Ticket Already Open')
    .setDescription(
      `You already have an open deposit ticket: <#${channelId}>\n\n` +
        'Open it and pick a Robux amount from the menu.',
    )
    .addFields({ name: '⏳ Ticket Closes', value: `<t:${unix}:R>`, inline: true });
}

export function depositSoonEmbed(amount) {
  return baseEmbed()
    .setTitle('💜 Robux Deposit')
    .setDescription(
      `You picked **${formatRobux(amount)}** in Robux.\n\n` +
        '**Robux deposits are not available yet.** This feature is coming soon!',
    )
    .addFields(
      { name: '💳 Selected Amount', value: formatRobux(amount), inline: true },
      { name: '🟣 Status', value: 'Coming Soon', inline: true },
    );
}

export function ticketPrivateEmbed(ownerId) {
  return baseEmbed()
    .setTitle('🔒 Private Deposit Ticket')
    .setDescription(`Only <@${ownerId}> can choose a deposit amount in this ticket.`);
}

export function ticketClosedEmbed() {
  return baseEmbed()
    .setTitle('🔒 Ticket Closed')
    .setDescription('This deposit ticket is closing. The channel will be removed in a moment.');
}

export function ticketExpiredEmbed() {
  return baseEmbed()
    .setTitle('⌛ Ticket Expired')
    .setDescription('This deposit ticket reached its time limit and will now be removed.');
}
