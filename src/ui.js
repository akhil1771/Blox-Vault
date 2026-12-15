import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from 'discord.js';

export const BRAND_COLOR = 0x8b5cf6;
export const BRAND_FOOTER = 'Blox Vault · Robux Wallet & Games';
export const DEPOSIT_AMOUNTS = [100, 250, 500, 1000, 2500, 5000, 10_000];

export function formatRobux(amount) {
  const value = Math.trunc(Number(amount) || 0);
  return `R$ ${value.toLocaleString('en-US')}`;
}

function moneyCode(amount) {
  return `\`${formatRobux(amount)}\``;
}

function separator() {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function quoteLine(line) {
  return line ? `> ${line}` : '>';
}

function headerContent(title, quote = []) {
  return [`# ${title}`, ...quote.map(quoteLine)].join('\n');
}

function statLine({ label, value }) {
  return `**${label}** · ${value}`;
}

function footerContent(text) {
  return `-# ${text}`;
}

export function basePanel({ title, quote = [], stats = [], footer = BRAND_FOOTER }) {
  const panel = new ContainerBuilder()
    .setAccentColor(BRAND_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerContent(title, quote)));

  if (stats.length > 0) {
    panel
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(stats.map((stat) => statLine(stat)).join('\n')),
      );
  }

  if (footer) {
    panel
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(footerContent(footer)));
  }

  return panel;
}

export function errorPanel(title, description) {
  return basePanel({ title, quote: String(description).split('\n') });
}

export function walletPanel(wallet) {
  const winRate =
    wallet.gamesPlayed > 0
      ? `${((wallet.wins / wallet.gamesPlayed) * 100).toFixed(1)}%`
      : '—';

  return basePanel({
    title: 'Wallet',
    quote: [
      'Your Robux balance and lifetime game stats.',
      `**Balance** · ${moneyCode(wallet.balance)}`,
    ],
    stats: [
      { label: 'Games played', value: `**${wallet.gamesPlayed.toLocaleString('en-US')}**` },
      { label: 'Wins', value: `**${wallet.wins.toLocaleString('en-US')}**` },
      { label: 'Win rate', value: `**${winRate}**` },
      { label: 'Total wagered', value: moneyCode(wallet.totalWagered) },
      { label: 'Total winnings', value: moneyCode(wallet.totalWon) },
    ],
  });
}

export function gameResultPanel({ title, quote, fields = [], amount, payout, balance }) {
  return basePanel({
    title,
    quote,
    stats: [
      ...fields,
      { label: 'Bet', value: moneyCode(amount) },
      { label: 'Payout', value: moneyCode(payout) },
      { label: 'New balance', value: `**${formatRobux(balance)}**` },
    ],
  });
}

export function depositSelectRow(ownerId) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`deposit_amount:${ownerId}`)
    .setPlaceholder('Choose a Robux amount')
    .addOptions(
      DEPOSIT_AMOUNTS.map((amount) => ({
        label: `${amount.toLocaleString('en-US')} Robux`,
        value: String(amount),
      })),
    );

  return new ActionRowBuilder().addComponents(menu);
}

export function ticketCloseRow(ownerId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`ticket_close:${ownerId}`)
      .setLabel('Close Ticket')
      .setStyle(ButtonStyle.Secondary),
  );
}

export function depositTicketPanel({ ownerId, expiresAt }) {
  const unix = Math.floor(expiresAt / 1000);

  return new ContainerBuilder()
    .setAccentColor(BRAND_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        headerContent('Robux Deposit', [
          `Welcome, <@${ownerId}>. This is your private deposit ticket.`,
          'Choose the Robux amount you want to deposit.',
          '**Deposit status** · Coming soon',
        ]),
      ),
    )
    .addSeparatorComponents(separator())
    .addActionRowComponents(depositSelectRow(ownerId))
    .addActionRowComponents(ticketCloseRow(ownerId))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        footerContent(`Only you can use this menu · This ticket closes <t:${unix}:R>`),
      ),
    );
}

export function depositOpenedPanel(channelId, expiresAt) {
  const unix = Math.floor(expiresAt / 1000);
  return basePanel({
    title: 'Deposit Ticket Opened',
    quote: [
      `Your private ticket is ready: <#${channelId}>`,
      'Open the channel and choose a Robux amount.',
      `**Ticket closes** · <t:${unix}:R>`,
    ],
  });
}

export function depositExistingPanel(channelId, expiresAt) {
  const unix = Math.floor(expiresAt / 1000);
  return basePanel({
    title: 'Deposit Ticket Already Open',
    quote: [
      `You already have an open deposit ticket: <#${channelId}>`,
      'Open it and choose a Robux amount.',
      `**Ticket closes** · <t:${unix}:R>`,
    ],
  });
}

export function depositSoonPanel(amount) {
  return basePanel({
    title: 'Robux Deposit',
    quote: [
      `You picked ${moneyCode(amount)} in Robux.`,
      '**Robux deposits are not available yet.** This feature is coming soon.',
      '**Status** · Coming soon',
    ],
  });
}

export function ticketPrivatePanel(ownerId) {
  return basePanel({
    title: 'Private Deposit Ticket',
    quote: [`Only <@${ownerId}> can choose a deposit amount in this ticket.`],
  });
}

export function ticketClosedPanel() {
  return basePanel({
    title: 'Ticket Closed',
    quote: ['This deposit ticket is closing. The channel will be removed in a moment.'],
  });
}

export function ticketExpiredPanel() {
  return basePanel({
    title: 'Ticket Expired',
    quote: ['This deposit ticket reached its time limit and will now be removed.'],
  });
}
