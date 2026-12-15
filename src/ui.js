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
import { MINES_GRID_SIZE, cardLabel, handValue } from './games.js';

export const BRAND_COLOR = 0x8b5cf6;
export const WIN_COLOR = 0x22c55e;
export const LOSS_COLOR = 0xef4444;
export const BRAND_FOOTER = 'Blox Vault · Robux Wallet & Games';
export const DEPOSIT_AMOUNTS = [100, 250, 500, 1000, 2500, 5000, 10_000];

export function formatRobux(amount) {
  const value = Math.trunc(Number(amount) || 0);
  return `R$ ${value.toLocaleString('en-US')}`;
}

export function formatMultiplier(value) {
  return `${Number(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}×`;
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

function outcomeColor(outcome) {
  if (outcome === 'win') {
    return WIN_COLOR;
  }
  if (outcome === 'loss') {
    return LOSS_COLOR;
  }
  return BRAND_COLOR;
}

export function basePanel({
  title,
  quote = [],
  stats = [],
  actionRows = [],
  footer = BRAND_FOOTER,
  accentColor = BRAND_COLOR,
}) {
  const panel = new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerContent(title, quote)));

  if (stats.length > 0) {
    panel
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(stats.map((stat) => statLine(stat)).join('\n')),
      );
  }

  if (actionRows.length > 0) {
    panel.addSeparatorComponents(separator());
    for (const row of actionRows) {
      panel.addActionRowComponents(row);
    }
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

export function expiredGamePanel(gameName = 'This game') {
  return basePanel({
    title: 'Game Expired',
    quote: [
      `${gameName} expired before it finished.`,
      '**Outcome** · Loss · the stake was forfeited.',
    ],
    accentColor: LOSS_COLOR,
  });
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

export function gameAnimationPanel({ title, quote, fields = [], amount }) {
  return basePanel({
    title,
    quote,
    stats: [...fields, { label: 'Stake', value: moneyCode(amount) }],
  });
}

export function gameResultPanel({
  title,
  quote,
  fields = [],
  amount,
  payout,
  balance,
  outcome = null,
}) {
  return basePanel({
    title,
    quote,
    accentColor: outcomeColor(outcome),
    stats: [
      ...fields,
      { label: 'Stake', value: moneyCode(amount) },
      { label: 'Payout', value: moneyCode(payout) },
      { label: 'New balance', value: `**${formatRobux(balance)}**` },
    ],
  });
}

export function blackjackPanel({
  gameId = null,
  ownerId,
  amount,
  player,
  dealer,
  revealDealer = false,
  outcome = null,
  payout = 0,
  balance = null,
  quote = [],
  expiresAt = null,
}) {
  const active = outcome === null;
  const playerTotal = handValue(player);
  const dealerTotal = handValue(dealer);
  const stats = [
    { label: 'Your hand', value: player.map(cardLabel).join(' + ') },
    { label: 'Your total', value: `**${playerTotal}**` },
    {
      label: 'Dealer hand',
      value: revealDealer ? dealer.map(cardLabel).join(' + ') : `${cardLabel(dealer[0])} + Hidden`,
    },
    { label: 'Dealer total', value: revealDealer ? `**${dealerTotal}**` : 'Hidden' },
    { label: 'Stake', value: moneyCode(amount) },
  ];

  if (!active) {
    stats.push(
      { label: 'Payout', value: moneyCode(payout) },
      { label: 'New balance', value: `**${formatRobux(balance)}**` },
    );
  }

  const actionRows = [];
  if (active) {
    actionRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`blackjack:hit:${gameId}`)
          .setLabel('Hit')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`blackjack:stand:${gameId}`)
          .setLabel('Stand')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  const envelope = active
    ? expiresAt
      ? `Only <@${ownerId}> can play this game · This game expires <t:${Math.floor(expiresAt / 1000)}:R>`
      : `Only <@${ownerId}> can play this game`
    : BRAND_FOOTER;

  return basePanel({
    title: 'Blackjack',
    quote: quote.length > 0 ? quote : ['Your turn. Hit or stand.'],
    stats,
    actionRows,
    accentColor: outcomeColor(outcome),
    footer: envelope,
  });
}

function minesGridRows({ gameId = null, revealed, mines = [], revealMines = false, locked = false }) {
  const revealedSet = revealed instanceof Set ? revealed : new Set(revealed);
  const mineSet = mines instanceof Set ? mines : new Set(mines);
  const rows = [];

  for (let start = 0; start < MINES_GRID_SIZE; start += 5) {
    const row = new ActionRowBuilder();
    for (let index = start; index < start + 5; index += 1) {
      const label = String(index + 1);
      if (revealedSet.has(index)) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mines:open:${gameId ?? 'done'}:${index}`)
            .setLabel(label)
            .setStyle(ButtonStyle.Success)
            .setDisabled(true),
        );
      } else if (revealMines && mineSet.has(index)) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mines:mine:${gameId ?? 'done'}:${index}`)
            .setLabel('Mine')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(true),
        );
      } else if (locked) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mines:tile:${gameId ?? 'done'}:${index}`)
            .setLabel(label)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
        );
      } else {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mines:reveal:${gameId ?? 'done'}:${index}`)
            .setLabel(label)
            .setStyle(ButtonStyle.Secondary),
        );
      }
    }
    rows.push(row);
  }

  return rows;
}

export function minesActivePanel({
  gameId,
  ownerId,
  amount,
  mineCount,
  revealed,
  safePicks,
  multiplier,
  cashoutValue,
  expiresAt,
}) {
  const gridRows = minesGridRows({ gameId, revealed });
  const cashoutRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`mines:cashout:${gameId}`)
      .setLabel(safePicks > 0 ? `Cash Out · ${formatRobux(cashoutValue)}` : 'Cash Out')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(safePicks === 0),
  );
  const stats = [
    { label: 'Stake', value: moneyCode(amount) },
    { label: 'Mines', value: `**${mineCount}**` },
    { label: 'Safe picks', value: `**${safePicks}**` },
    { label: 'Current multiplier', value: `**${formatMultiplier(multiplier)}**` },
    { label: 'Cash out value', value: `**${formatRobux(cashoutValue)}**` },
  ]
    .map((stat) => statLine(stat))
    .join('\n');

  const panel = new ContainerBuilder()
    .setAccentColor(BRAND_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        headerContent('Mines', [
          `${mineCount} mines on a 5×5 grid. Reveal safe tiles and cash out anytime.`,
          'Cash out before you hit a mine.',
        ]),
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(stats))
    .addSeparatorComponents(separator());

  for (const row of [...gridRows, cashoutRow]) {
    panel.addActionRowComponents(row);
  }

  panel.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      footerContent(
        `Only <@${ownerId}> can play this game · This game expires <t:${Math.floor(expiresAt / 1000)}:R>`,
      ),
    ),
  );

  return panel;
}

export function minesResultPanel({
  amount,
  mineCount,
  revealed,
  mines,
  outcome,
  payout,
  balance,
  safePicks,
  multiplier,
  quote,
}) {
  const gridRows = minesGridRows({
    revealed,
    mines,
    revealMines: outcome === 'loss',
    locked: true,
  });
  const stats = [
    { label: 'Stake', value: moneyCode(amount) },
    { label: 'Mines', value: `**${mineCount}**` },
    { label: 'Safe picks', value: `**${safePicks}**` },
  ];

  if (outcome === 'win') {
    stats.push({ label: 'Multiplier', value: `**${formatMultiplier(multiplier)}**` });
  }
  stats.push(
    { label: 'Payout', value: moneyCode(payout) },
    { label: 'New balance', value: `**${formatRobux(balance)}**` },
  );

  return basePanel({
    title: 'Mines',
    quote,
    stats,
    actionRows: gridRows,
    accentColor: outcomeColor(outcome),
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
