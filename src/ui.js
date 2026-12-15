import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  UserSelectMenuBuilder,
} from 'discord.js';
import { MINES_GRID_SIZE, cardLabel, handValue } from './games.js';
import { ROOM_PLANS } from './rooms.js';

export const BRAND_COLOR = 0x8b5cf6;
export const WIN_COLOR = 0x22c55e;
export const LOSS_COLOR = 0xef4444;
export const BRAND_FOOTER = 'Blox Vault · Robux Wallet & Games';
export const DEPOSIT_AMOUNTS = [100, 250, 500, 1000, 2500, 5000, 10_000];

export function formatRobux(amount) {
  const value = Math.trunc(Number(amount) || 0);
  return `R$ ${value.toLocaleString('en-US')}`;
}

export function formatSignedRobux(amount) {
  const value = Math.trunc(Number(amount) || 0);
  if (value > 0) {
    return `+R$ ${value.toLocaleString('en-US')}`;
  }
  if (value < 0) {
    return `-R$ ${Math.abs(value).toLocaleString('en-US')}`;
  }
  return 'R$ 0';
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

function fairnessStats(fairness) {
  if (!fairness) {
    return [];
  }
  return [
    { label: 'Server seed', value: `\`${fairness.serverSeed}\`` },
    { label: 'Client seed', value: `\`${fairness.clientSeed}\`` },
    { label: 'Nonce', value: `**${fairness.nonce}**` },
  ];
}

export function expiredGamePanel(gameName = 'This game', fairness = null) {
  const lines = [
    `${gameName} expired before it finished.`,
    '**Outcome** · Loss · the stake was forfeited.',
  ];
  if (fairness) {
    lines.push(`**Server seed** · \`${fairness.serverSeed}\``);
    lines.push(`**Client seed** · \`${fairness.clientSeed}\``);
    lines.push(`**Nonce** · **${fairness.nonce}**`);
  }
  return basePanel({
    title: 'Game Expired',
    quote: lines,
    accentColor: LOSS_COLOR,
    actionRows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('fair:show')
          .setLabel('Provably Fair')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

export function walletPanel(wallet, user = null) {
  const winRate =
    wallet.gamesPlayed > 0
      ? `${((wallet.wins / wallet.gamesPlayed) * 100).toFixed(1)}%`
      : '—';
  const displayName = user?.displayName || user?.username || 'Player';
  const avatarUrl = user?.avatarUrl || null;
  const quote = [
    `**${displayName}** · Robux balance and lifetime game stats.`,
    `**Balance** · ${moneyCode(wallet.balance)}`,
  ];
  const stats = [
    { label: 'Games played', value: `**${wallet.gamesPlayed.toLocaleString('en-US')}**` },
    { label: 'Wins', value: `**${wallet.wins.toLocaleString('en-US')}**` },
    { label: 'Win rate', value: `**${winRate}**` },
    { label: 'Total wagered', value: moneyCode(wallet.totalWagered) },
    { label: 'Total winnings', value: moneyCode(wallet.totalWon) },
  ];
  const actionRows = [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('wallet:deposit')
        .setLabel('Deposit')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('wallet:room')
        .setLabel('My Room')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];

  if (!avatarUrl) {
    return basePanel({ title: 'Wallet', quote, stats, actionRows });
  }

  const panel = new ContainerBuilder()
    .setAccentColor(BRAND_COLOR)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            [headerContent('Wallet', quote)].join('\n'),
          ),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl)),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(stats.map((stat) => statLine(stat)).join('\n')),
    )
    .addSeparatorComponents(separator());

  for (const row of actionRows) {
    panel.addActionRowComponents(row);
  }

  panel
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(footerContent(BRAND_FOOTER)));

  return panel;
}

export function accountPanel({ wallet, user = null, room = null }) {
  const displayName = user?.displayName || user?.username || 'Player';
  const avatarUrl = user?.avatarUrl || null;
  const winRate =
    wallet.gamesPlayed > 0
      ? `${((wallet.wins / wallet.gamesPlayed) * 100).toFixed(1)}%`
      : '—';
  const netProfit = wallet.netProfit ?? 0;
  const roomValue = room
    ? room.plan === 'time'
      ? `<#${room.channelId}> · expires <t:${Math.floor(room.expiresAt / 1000)}:R>`
      : `<#${room.channelId}> · **${room.gamesLeft}** game${room.gamesLeft === 1 ? '' : 's'} left`
    : 'No active room';

  const header = [headerContent('Account', [`**${displayName}** · Robux wallet overview`])];
  const panel = new ContainerBuilder().setAccentColor(BRAND_COLOR);

  if (avatarUrl) {
    panel.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(header[0]))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl)),
    );
  } else {
    panel.addTextDisplayComponents(new TextDisplayBuilder().setContent(header[0]));
  }

  panel
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `## ${formatRobux(wallet.balance)}`,
          '-# Available balance',
          statLine({ label: 'Active coin', value: '**Robux** · RBX · Cash' }),
          statLine({ label: 'Pending', value: '**R$ 0** · no open withdrawals' }),
          statLine({
            label: 'Overall P/L',
            value: `**${formatSignedRobux(netProfit)}** · all time`,
          }),
        ].join('\n'),
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          statLine({
            label: 'Bets',
            value: `**${wallet.gamesPlayed.toLocaleString('en-US')}** · ${moneyCode(wallet.totalWagered)} wagered`,
          }),
          statLine({ label: 'Win rate', value: `**${winRate}**` }),
          statLine({ label: 'Private room', value: roomValue }),
        ].join('\n'),
      ),
    )
    .addSeparatorComponents(separator())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('account:wallet')
          .setLabel('Wallet')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('account:deposit')
          .setLabel('Deposit')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('account:room')
          .setLabel('My Room')
          .setStyle(ButtonStyle.Secondary),
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(footerContent('Blox Vault · play responsibly')),
    );

  return panel;
}

export function roomAccessLabel(room) {
  if (!room) {
    return 'None';
  }
  if (room.plan === 'games') {
    return `Included · **${room.gamesLeft}** game${room.gamesLeft === 1 ? '' : 's'} left`;
  }
  if (room.plan === 'time') {
    return `Included · expires <t:${Math.floor(room.expiresAt / 1000)}:R>`;
  }
  return 'Included · one game';
}

export function betConfirmPanel({
  gameId,
  ownerId,
  gameName,
  amount,
  roomFee = 0,
  room = null,
  fields = [],
  expiresAt,
  useRoom = false,
  fairness = null,
}) {
  const charge = useRoom ? amount + (room ? 0 : roomFee) : amount;
  let roomLine;
  if (!useRoom) {
    roomLine = { label: 'Play area', value: '**Normal channel** · no room fee' };
  } else if (room) {
    roomLine = { label: 'Play area', value: `**Private room** · ${roomAccessLabel(room)}` };
  } else {
    roomLine = {
      label: 'Play area',
      value: `**Private room** · **${formatRobux(roomFee)}** · 5% of bet (one game)`,
    };
  }

  return basePanel({
    title: 'Confirm Bet',
    quote: [
      `**Game** · ${gameName}`,
      useRoom
        ? 'Review your bet. The game will start in your private room.'
        : 'Review your bet. The game will start in this channel.',
      'Provably fair · the server seed hash is locked before you confirm and the server seed is shown after the game.',
    ],
    stats: [
      ...fields,
      { label: 'Bet', value: moneyCode(amount) },
      roomLine,
      ...(fairness
        ? [{ label: 'Server seed hash', value: `\`${fairness.serverSeedHash}\`` }]
        : []),
      { label: 'Total charge', value: `**${formatRobux(charge)}**` },
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`bet:confirm:${gameId}`)
          .setLabel('Confirm Bet')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`bet:cancel:${gameId}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`bet:room:${gameId}`)
          .setLabel(useRoom ? 'Play in Channel' : 'Play in Room')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    footer: `Only <@${ownerId}> can confirm this bet · This bet expires <t:${Math.floor(expiresAt / 1000)}:R>`,
  });
}

export function betCancelPanel() {
  return basePanel({
    title: 'Bet Cancelled',
    quote: ['This bet was cancelled.', 'No Robux was charged.'],
  });
}

export function betExpiredPanel() {
  return basePanel({
    title: 'Bet Expired',
    quote: ['This bet confirmation expired.', 'Run the game command again to start a new bet.'],
  });
}

export function gameStartedPanel({ channelId, gameName, amount, fee = 0, room = null }) {
  const lines = [
    `Your ${gameName} game is in <#${channelId}>.`,
    `**Bet** · ${moneyCode(amount)}`,
  ];
  if (fee > 0) {
    lines.push(`**Play area** · **Private room** · **${formatRobux(fee)}** room fee · 5% of bet (one game)`);
  } else if (room) {
    lines.push(`**Play area** · **Private room** · ${roomAccessLabel(room)}`);
  } else {
    lines.push('**Play area** · **Normal channel** · no room fee');
  }
  lines.push(`**Charged** · **${formatRobux(amount + fee)}**`);
  return basePanel({ title: 'Game Started', quote: lines });
}

export function transferPanel({ senderId, recipientId, amount, balance }) {
  return basePanel({
    title: 'Transfer Sent',
    quote: [
      `<@${senderId}> sent **${formatRobux(amount)}** to <@${recipientId}>.`,
      `**Your balance** · ${moneyCode(balance)}`,
    ],
  });
}

export function roomBuyPanel({ userId, notice = null }) {
  return basePanel({
    title: 'Buy a Private Room',
    quote: [
      ...(notice ? [notice] : []),
      'You do not own a room yet.',
      'Buy a room with time or games. Only you and the friends you add can see it.',
      'Games play in the current channel by default. Pick Play in Room in the bet confirmation to play in your private room for 5% of the bet.',
    ],
    stats: ROOM_PLANS.map((plan) => ({
      label: plan.label,
      value: `**${formatRobux(plan.price)}**`,
    })),
    actionRows: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`room:buy:${userId}`)
          .setPlaceholder('Choose a room plan')
          .addOptions(
            ROOM_PLANS.map((plan) => ({
              label: `${plan.label} · ${formatRobux(plan.price)}`,
              value: plan.key,
              description: plan.description,
            })),
          ),
      ),
    ],
    footer: `Only <@${userId}> can manage this room`,
  });
}

export function roomManagePanel({ room, ownerId, notice = null }) {
  const planLabel = room.plan === 'time' ? 'Time' : 'Games';
  const stats = [
    { label: 'Room', value: `<#${room.channelId}>` },
    { label: 'Plan', value: `**${planLabel}**` },
  ];
  if (room.plan === 'time') {
    stats.push({
      label: 'Expires',
      value: `<t:${Math.floor(room.expiresAt / 1000)}:R>`,
    });
  } else {
    stats.push({ label: 'Games left', value: `**${room.gamesLeft}**` });
  }
  const members = [...room.members];
  stats.push({
    label: 'Members',
    value: members.length > 0 ? members.map((id) => `<@${id}>`).join(', ') : 'No friends added yet',
  });

  return basePanel({
    title: 'Your Private Room',
    quote: [
      ...(notice ? [notice] : []),
      'Add friends, remove friends, or close the room.',
    ],
    stats,
    actionRows: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`room:manage:${ownerId}`)
          .setPlaceholder('Manage your room')
          .addOptions(
            { label: 'Add Member', value: 'add', description: 'Choose a server member to add' },
            {
              label: 'Remove Member',
              value: 'remove',
              description: 'Choose a member to remove',
            },
            { label: 'Close Room', value: 'close', description: 'Close and delete your room' },
          ),
      ),
    ],
    footer: `Only <@${ownerId}> can manage this room`,
  });
}

export function roomAddMemberPanel({ room, ownerId }) {
  return basePanel({
    title: 'Add Member',
    quote: [
      `Choose a friend from this server to add to <#${room.channelId}>.`,
      'Added members can see and chat in your room.',
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`room:adduser:${ownerId}`)
          .setPlaceholder('Choose a member to add')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`room:back:${ownerId}`)
          .setLabel('Back to Room')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    footer: `Only <@${ownerId}> can manage this room`,
  });
}

export function roomRemoveMemberPanel({ room, ownerId, members = [] }) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`room:removepick:${ownerId}`)
    .setPlaceholder('Choose a member to remove')
    .addOptions(
      members.slice(0, 25).map((member) => ({
        label: member.name,
        value: member.id,
        description: 'Remove from this room',
      })),
    );

  return basePanel({
    title: 'Remove Member',
    quote: [
      `Choose a member to remove from <#${room.channelId}>.`,
      'Removed members can no longer see the room.',
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(menu),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`room:back:${ownerId}`)
          .setLabel('Back to Room')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    footer: `Only <@${ownerId}> can manage this room`,
  });
}

export function roomClosedPanel() {
  return basePanel({
    title: 'Room Closed',
    quote: ['Your private room is closing.', 'The channel will be removed in a moment.'],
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
  fairness = null,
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
      ...fairnessStats(fairness),
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('fair:show')
          .setLabel('Provably Fair')
          .setStyle(ButtonStyle.Secondary),
      ),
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
  fairness = null,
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
      ...fairnessStats(fairness),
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
  } else {
    actionRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('fair:show')
          .setLabel('Provably Fair')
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
            .setLabel('💣')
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
  fairness = null,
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
    ...fairnessStats(fairness),
  );

  return basePanel({
    title: 'Mines',
    quote,
    stats,
    actionRows: [
      ...gridRows,
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('fair:show')
          .setLabel('Provably Fair')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    accentColor: outcomeColor(outcome),
  });
}

export function fairPanel({ clientSeed, notice = null }) {
  return basePanel({
    title: 'Provably Fair',
    quote: [
      ...(notice ? [notice] : []),
      `**Client seed** · \`${clientSeed}\``,
      'Every bet gets a new random server seed. Confirm Bet shows the SHA-256 hash of that seed before you confirm. After the game ends, the result shows the server seed so you can check the hash and replay the result.',
      'Use `/fair seed:<text>` to choose your own client seed. It applies to new bets.',
    ],
    stats: [
      { label: 'Formula', value: 'HMAC-SHA256(serverSeed, clientSeed:nonce:cursor)' },
      { label: 'Hash check', value: 'SHA-256(serverSeed) must equal the server seed hash in Confirm Bet' },
      { label: 'Bytes', value: 'Each block gives 8 numbers from its 4-byte big-endian groups · cursor starts at 0' },
      { label: 'Coinflip', value: '1 number from 0 to 1 · 0 is Heads, 1 is Tails' },
      { label: 'Limbo', value: '1 number from 1 to 1,000,000 · result = floor(100,000,000 / number) / 100 · pays floor(stake × target × 0.90)' },
      { label: 'Dice', value: '1 number from 1 to 6' },
      { label: 'Slots', value: '3 numbers from 0 to 99 · 0-39 Cherry, 40-69 Lemon, 70-87 Bell, 88-95 Diamond, 96-99 Seven' },
      { label: 'Blackjack', value: '6-deck shoe shuffled with Fisher-Yates · the last card is drawn first' },
      { label: 'Mines', value: '25 tiles shuffled with Fisher-Yates · the first tiles are mines' },
    ],
    footer: 'Integer draws skip values above the fair limit so every value in the range has the same chance.',
  });
}

export function depositSelectRow(ownerId) {
  const options = [
    ...DEPOSIT_AMOUNTS.map((amount) => ({
      label: `${amount.toLocaleString('en-US')} Robux`,
      value: String(amount),
    })),
    {
      label: 'Custom amount',
      value: 'custom',
      description: 'Enter your own Robux amount',
    },
  ];
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`deposit_amount:${ownerId}`)
    .setPlaceholder('Choose a Robux amount')
    .addOptions(options);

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

export function depositRequestPanel({ requestId, reference = null, userId, amount, status, gamepassLink = null, transactionId = null }) {
  const title =
    status === 'completed'
      ? 'Deposit Completed'
      : status === 'declined'
        ? 'Deposit Declined'
        : 'Deposit Request';
  const statusText =
    status === 'pending_link'
      ? 'Awaiting gamepass link from admin'
      : status === 'awaiting_payment'
        ? 'Gamepass link sent · waiting for payment'
        : status === 'verifying'
          ? 'Payment submitted · verification pending'
          : status === 'completed'
            ? 'Deposit completed'
            : status === 'declined'
              ? 'Deposit declined'
              : String(status);

  const quote = [
    `**User** · <@${userId}>`,
    `**Amount** · ${moneyCode(amount)}`,
    ...(reference ? [`**Reference** · ${reference}`] : []),
    `**Status** · ${statusText}`,
  ];
  if (gamepassLink) {
    quote.push(`**Gamepass link** · ${gamepassLink}`);
  }
  if (transactionId) {
    quote.push(`**Transaction** · ${transactionId}`);
  }

  const actionRows = [];
  if (status === 'pending_link') {
    actionRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`deposit:sendlink:${requestId}`)
          .setLabel('Send Gamepass Link')
          .setStyle(ButtonStyle.Primary),
      ),
    );
  }
  if (status === 'verifying') {
    actionRows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`deposit:approve:${requestId}`)
          .setLabel('Approve')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`deposit:decline:${requestId}`)
          .setLabel('Decline')
          .setStyle(ButtonStyle.Danger),
      ),
    );
  }

  return basePanel({
    title,
    quote,
    actionRows,
    footer: `Request ${requestId}`,
  });
}

export function depositPaymentPanel({ ownerId, amount, gamepassLink, requestId, reference = null }) {
  return basePanel({
    title: 'Robux Deposit',
    quote: [
      `Pay ${moneyCode(amount)} using this gamepass:`,
      String(gamepassLink),
      ...(reference ? [`**Reference** · ${reference}`] : []),
      'After you pay, click **I Paid** and enter your Roblox transaction ID.',
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`deposit:paid:${requestId}`)
          .setLabel('I Paid')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`ticket_close:${ownerId}`)
          .setLabel('Close Ticket')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

export function depositDeclinedPanel({ ownerId, amount, gamepassLink, requestId, reference = null }) {
  return basePanel({
    title: 'Deposit Declined',
    quote: [
      'The admin could not verify your payment.',
      'Make sure you bought the gamepass, then try again.',
      ...(reference ? [`**Reference** · ${reference}`] : []),
      ...(gamepassLink ? [String(gamepassLink)] : []),
    ],
    actionRows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`deposit:paid:${requestId}`)
          .setLabel('I Paid Again')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  });
}

export function depositLogPanel({ userId, amount, gamepassLink, adminId, reference = null, transactionId = null }) {
  return basePanel({
    title: 'Deposit Completed',
    quote: [
      `<@${userId}> deposited ${moneyCode(amount)}.`,
      ...(reference ? [`**Reference** · ${reference}`] : []),
      ...(transactionId ? [`**Transaction** · ${transactionId}`] : []),
      ...(gamepassLink ? [`Gamepass: ${String(gamepassLink)}`] : []),
      `Approved by <@${adminId}>.`,
    ],
  });
}
