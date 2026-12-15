import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ButtonStyle, MessageFlags } from 'discord.js';
import { loadConfig } from '../src/config.js';
import { commandData } from '../src/commands.js';
import { startHealthServer, startKeepAlive } from '../src/health.js';
import { createInteractionHandler } from '../src/interactions.js';
import { parseTicketTopic } from '../src/tickets.js';
import {
  BRAND_COLOR,
  DEPOSIT_AMOUNTS,
  LOSS_COLOR,
  WIN_COLOR,
  basePanel,
  betCancelPanel,
  betConfirmPanel,
  betExpiredPanel,
  blackjackPanel,
  depositExistingPanel,
  depositOpenedPanel,
  depositSelectRow,
  depositSoonPanel,
  depositTicketPanel,
  errorPanel,
  expiredGamePanel,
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
  ticketCloseRow,
  ticketClosedPanel,
  ticketExpiredPanel,
  ticketPrivatePanel,
  walletPanel,
} from '../src/ui.js';
import { ROOM_PLANS, roomFeeForBet, roomTopic, parseRoomTopic, findRoomPlan } from '../src/rooms.js';

const silentLogger = { log() {}, warn() {}, error() {} };
const baseEnv = {
  BOT_TOKEN: 'test-token',
  CLIENT_ID: '123456789012345678',
  GUILD_ID: '876543210987654321',
};
const EMOJI_PATTERN = /\p{Extended_Pictographic}|\uFE0F/u;

function panelText(panel) {
  const texts = [];
  const visit = (node) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== 'object') {
      return;
    }
    if (node.type === 10) {
      texts.push(node.content);
    }
    visit(node.components ?? []);
  };
  visit(panel.toJSON());
  return texts.join('\n');
}

function countComponents(node) {
  if (Array.isArray(node)) {
    return node.reduce((sum, item) => sum + countComponents(item), 0);
  }
  if (!node || typeof node !== 'object') {
    return 0;
  }
  const self = typeof node.type === 'number' ? 1 : 0;
  return self + countComponents(node.components ?? []);
}

function buttonsIn(panel) {
  return panel
    .toJSON()
    .components.filter((component) => component.type === 1)
    .flatMap((row) => row.components);
}

const card = (rank, suit) => ({ rank, suit });

function makeCommandInteraction(commandName, options = {}) {
  const channel = {
    id: '900000000000000011',
    sent: [],
    async send(payload) {
      const message = {
        payloads: [payload],
        edits: [],
        async edit(editPayload) {
          message.edits.push(editPayload);
          return message;
        },
      };
      this.sent.push(message);
      return message;
    },
  };
  return {
    commandName,
    guildId: '900000000000000002',
    guild: { id: '900000000000000002' },
    channelId: channel.id,
    channel,
    user: { id: '111111111111111111' },
    deferred: false,
    replied: false,
    calls: [],
    options: {
      getInteger: (name) => options[name],
      getString: (name) => options[name],
      getNumber: (name) => options[name],
      getUser: (name) => options[name],
    },
    isChatInputCommand: () => true,
    isStringSelectMenu: () => false,
    isButton: () => false,
    isMessageComponent: () => false,
    isRepliable: () => true,
    async deferReply(payload = {}) {
      this.calls.push({ method: 'deferReply', payload });
      this.deferred = true;
    },
    async editReply(payload) {
      this.calls.push({ method: 'editReply', payload });
      this.replied = true;
    },
    async reply(payload) {
      this.calls.push({ method: 'reply', payload });
      this.replied = true;
    },
    async followUp(payload) {
      this.calls.push({ method: 'followUp', payload });
    },
  };
}

test('config applies defaults and rejects missing or malformed values', () => {
  const config = loadConfig(baseEnv);
  assert.equal(config.startingBalance, 1000);
  assert.equal(config.port, 3000);
  assert.equal(config.ticketLifetimeMs, 900_000);
  assert.equal(config.databaseUrl, null);
  assert.equal(config.keepAliveUrl, null);
  assert.equal(
    loadConfig({ ...baseEnv, KEEP_ALIVE_URL: 'https://bot.example.com' }).keepAliveUrl,
    'https://bot.example.com',
  );
  assert.equal(
    loadConfig({ ...baseEnv, RENDER_EXTERNAL_URL: 'https://render.example.com' }).keepAliveUrl,
    'https://render.example.com',
  );

  assert.throws(() => loadConfig({}), /Missing required environment variables/);
  assert.throws(
    () => loadConfig({ ...baseEnv, CLIENT_ID: 'not-an-id' }),
    /CLIENT_ID must be a Discord ID/,
  );
  assert.throws(
    () => loadConfig({ ...baseEnv, STARTING_BALANCE: '-5' }),
    /STARTING_BALANCE must be a whole number/,
  );
});

test('all requested slash commands are registered', () => {
  const names = commandData.map((command) => command.name);
  for (const expected of [
    'wallet',
    'account',
    'deposit',
    'room',
    'fair',
    'transfer',
    'coinflip',
    'limbo',
    'dice',
    'slots',
    'blackjack',
    'mines',
  ]) {
    assert.ok(names.includes(expected), `missing /${expected}`);
  }

  const blackjack = commandData.find((command) => command.name === 'blackjack');
  assert.deepEqual(
    blackjack.options.map((option) => option.name),
    ['amount'],
  );

  const mines = commandData.find((command) => command.name === 'mines');
  assert.deepEqual(
    mines.options.map((option) => option.name),
    ['amount', 'mines'],
  );
  const mineOption = mines.options.find((option) => option.name === 'mines');
  assert.equal(mineOption.min_value, 1);
  assert.equal(mineOption.max_value, 24);
  assert.notEqual(mineOption.required, true);

  const fair = commandData.find((command) => command.name === 'fair');
  assert.deepEqual(
    fair.options.map((option) => option.name),
    ['seed'],
  );
  assert.notEqual(fair.options[0].required, true);

  const transfer = commandData.find((command) => command.name === 'transfer');
  assert.deepEqual(
    transfer.options.map((option) => option.name),
    ['user', 'amount'],
  );
  assert.equal(transfer.options.find((option) => option.name === 'user').required, true);
  assert.equal(transfer.options.find((option) => option.name === 'amount').min_value, 1);

  const coinflip = commandData.find((command) => command.name === 'coinflip');
  assert.deepEqual(
    coinflip.options.map((option) => option.name),
    ['amount', 'choice'],
  );
  assert.equal(coinflip.options.find((option) => option.name === 'choice').required, true);

  const limbo = commandData.find((command) => command.name === 'limbo');
  const target = limbo.options.find((option) => option.name === 'target');
  assert.equal(target.min_value, 1.01);
  assert.equal(target.max_value, 100);
});

test('panels use the purple accent, quoted text, separators, and Robux formatting', () => {
  assert.equal(BRAND_COLOR, 0x8b5cf6);
  assert.equal(formatRobux(1000), 'R$ 1,000');

  const base = basePanel({
    title: 'Test Panel',
    quote: ['A short description.'],
    stats: [{ label: 'Balance', value: '**R$ 1,000**' }],
  }).toJSON();
  assert.equal(base.type, 17);
  assert.equal(base.accent_color, BRAND_COLOR);
  assert.ok(base.components.some((component) => component.type === 14));
  const baseText = panelText(basePanel({ title: 'Test Panel' }));
  assert.match(baseText, /^# Test Panel/m);

  const wallet = walletPanel({
    balance: 1000,
    totalWagered: 200,
    totalWon: 300,
    gamesPlayed: 4,
    wins: 2,
  }).toJSON();
  assert.equal(wallet.type, 17);
  assert.equal(wallet.accent_color, BRAND_COLOR);
  const walletText = panelText(walletPanel({
    balance: 1000,
    totalWagered: 200,
    totalWon: 300,
    gamesPlayed: 4,
    wins: 2,
  }));
  assert.match(walletText, /^# Wallet/m);
  assert.match(walletText, /> \*\*Balance\*\* · `R\$ 1,000`/);
  assert.match(walletText, /\*\*Games played\*\* · \*\*4\*\*/);
  assert.match(walletText, /\*\*Win rate\*\* · \*\*50\.0%\*\*/);

  const ticket = depositTicketPanel({
    ownerId: '123456789012345678',
    expiresAt: 1_800_000_000_000,
  }).toJSON();
  assert.equal(ticket.type, 17);
  assert.equal(ticket.accent_color, BRAND_COLOR);
  const ticketText = panelText(depositTicketPanel({
    ownerId: '123456789012345678',
    expiresAt: 1_800_000_000_000,
  }));
  assert.match(ticketText, /<@123456789012345678>/);
  assert.match(ticketText, /private deposit ticket/);
});

test('deposit menu is tied to the ticket owner, has no emoji, and shows the coming-soon reply', () => {
  const ownerId = '123456789012345678';
  const row = depositSelectRow(ownerId).toJSON();
  const menu = row.components[0];
  assert.equal(menu.custom_id, `deposit_amount:${ownerId}`);
  assert.equal(menu.options.length, DEPOSIT_AMOUNTS.length + 1);
  assert.deepEqual(
    menu.options.map((option) => option.value),
    [...DEPOSIT_AMOUNTS.map(String), 'custom'],
  );
  assert.ok(menu.options.every((option) => option.emoji === undefined));

  const close = ticketCloseRow(ownerId).toJSON().components[0];
  assert.equal(close.custom_id, `ticket_close:${ownerId}`);
  assert.equal(close.label, 'Close Ticket');
  assert.equal(close.style, ButtonStyle.Secondary);
  assert.equal(close.emoji, undefined);

  const soon = depositSoonPanel(500);
  assert.equal(soon.toJSON().type, 17);
  assert.equal(soon.toJSON().accent_color, BRAND_COLOR);
  assert.match(panelText(soon), /coming soon/i);
  assert.match(panelText(soon), /R\$ 500/);
});

test('every UI panel is a purple Components V2 card with no emoji', () => {
  const ownerId = '123456789012345678';
  const panels = [
    errorPanel('Error', 'Something went wrong.'),
    walletPanel({ balance: 1000, totalWagered: 200, totalWon: 300, gamesPlayed: 4, wins: 2 }),
    gameResultPanel({
      title: 'Coinflip',
      quote: ['The coin landed on **Heads**.', '**Outcome** · Win · **+R$ 100** profit'],
      fields: [{ label: 'Your pick', value: '**Heads**' }],
      amount: 100,
      payout: 200,
      balance: 1100,
    }),
    depositTicketPanel({ ownerId, expiresAt: 1_800_000_000_000 }),
    depositOpenedPanel('123456789012345678', 1_800_000_000_000),
    depositExistingPanel('123456789012345678', 1_800_000_000_000),
    depositSoonPanel(500),
    ticketPrivatePanel(ownerId),
    ticketClosedPanel(),
    ticketExpiredPanel(),
    gameAnimationPanel({
      title: 'Limbo',
      quote: ['**Rolling** · 2.00×', 'Target · 2.00×'],
      fields: [{ label: 'Target', value: '**2.00×**' }],
      amount: 100,
    }),
  ];

  for (const panel of panels) {
    const json = panel.toJSON();
    assert.equal(json.type, 17);
    assert.equal(json.accent_color, BRAND_COLOR);
    assert.doesNotMatch(JSON.stringify(json), EMOJI_PATTERN);
  }

  const ticketJson = depositTicketPanel({ ownerId, expiresAt: 1_800_000_000_000 }).toJSON();
  const rows = ticketJson.components.filter((component) => component.type === 1);
  const select = rows.flatMap((row) => row.components).find((component) => component.type === 3);
  const button = rows.flatMap((row) => row.components).find((component) => component.type === 2);
  assert.equal(select.custom_id, `deposit_amount:${ownerId}`);
  assert.equal(button.custom_id, `ticket_close:${ownerId}`);
  assert.equal(button.style, ButtonStyle.Secondary);
});

function makeButtonInteraction(customId, userId = '111111111111111111') {
  return {
    customId,
    guildId: '900000000000000002',
    guild: { id: '900000000000000002' },
    user: { id: userId, username: 'Test User' },
    deferred: false,
    replied: false,
    calls: [],
    isChatInputCommand: () => false,
    isStringSelectMenu: () => false,
    isButton: () => true,
    isMessageComponent: () => true,
    isRepliable: () => true,
    async deferUpdate() {
      this.calls.push({ method: 'deferUpdate', payload: {} });
      this.deferred = true;
    },
    async reply(payload) {
      this.calls.push({ method: 'reply', payload });
      this.replied = true;
    },
    async deferReply(payload = {}) {
      this.calls.push({ method: 'deferReply', payload });
      this.deferred = true;
    },
    async editReply(payload) {
      this.calls.push({ method: 'editReply', payload });
    },
    async followUp(payload) {
      this.calls.push({ method: 'followUp', payload });
    },
  };
}

function makeRoomsStub() {
  const channel = {
    id: '900000000000000009',
    sent: [],
    async send(payload) {
      const message = {
        payloads: [payload],
        edits: [],
        async edit(editPayload) {
          message.edits.push(editPayload);
          return message;
        },
      };
      channel.sent.push(message);
      return message;
    },
  };
  const state = { owned: null, completed: [], closed: [] };
  const rooms = {
    channel,
    state,
    async preview(guildId, ownerId, amount) {
      return { room: state.owned, fee: state.owned ? 0 : roomFeeForBet(amount) };
    },
    async findOwnedRoom() {
      return state.owned;
    },
    async ensureRoom(guild, user, amount) {
      if (state.owned) {
        return { room: state.owned, created: false, fee: 0 };
      }
      const room = {
        channelId: channel.id,
        guildId: guild.id,
        ownerId: user.id,
        plan: 'single',
        expiresAt: Date.now() + 600_000,
        gamesLeft: 1,
        members: new Set(),
      };
      return { room, created: true, fee: roomFeeForBet(amount) };
    },
    async getChannel() {
      return channel;
    },
    async completeGame(roomId) {
      state.completed.push(roomId);
      if (state.owned?.plan === 'games') {
        state.owned.gamesLeft -= 1;
      }
    },
    async closeRoom(room) {
      state.closed.push(room.channelId);
    },
    async buyRoom(guild, user, planKey) {
      const plan = findRoomPlan(planKey);
      state.owned = {
        channelId: channel.id,
        guildId: guild.id,
        ownerId: user.id,
        plan: plan.type,
        gamesLeft: plan.games ?? 0,
        expiresAt: plan.type === 'time' ? Date.now() + plan.days * 86_400_000 : 0,
        members: new Set(),
      };
      return state.owned;
    },
    async addMember(room, userId) {
      room.members.add(userId);
      return room;
    },
    async removeMember(room, userId) {
      room.members.delete(userId);
      return room;
    },
    membersOf(room) {
      return [...room.members];
    },
  };
  return rooms;
}

test('deferred replies show confirmation, animation frames, and the final colored result', async () => {
  const state = {
    wallet: { balance: 1000, totalWagered: 0, totalWon: 0, gamesPlayed: 0, wins: 0 },
  };
  let rooms = makeRoomsStub();
  const handler = createInteractionHandler({
    store: {
      getWallet: async () => ({ ...state.wallet }),
      updateWallet: async (guildId, userId, mutate) => {
        const copy = { ...state.wallet };
        const result = mutate(copy);
        state.wallet = copy;
        return { wallet: { ...copy }, result };
      },
    },
    tickets: {
      openTicket: async () => ({
        channel: { id: '123456789012345678' },
        expiresAt: 1_800_000_000_000,
        existing: false,
      }),
    },
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });

  const walletInteraction = makeCommandInteraction('wallet');
  await handler(walletInteraction);
  assert.deepEqual(walletInteraction.calls[0], { method: 'deferReply', payload: {} });
  assert.equal(walletInteraction.calls[1].method, 'editReply');
  assert.equal(walletInteraction.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(walletInteraction.calls[1].payload.components[0].toJSON().type, 17);
  assert.match(panelText(walletInteraction.calls[1].payload.components[0]), /R\$ 1,000/);

  const depositInteraction = makeCommandInteraction('deposit');
  await handler(depositInteraction);
  assert.deepEqual(depositInteraction.calls[0], {
    method: 'deferReply',
    payload: { flags: MessageFlags.Ephemeral },
  });
  assert.equal(depositInteraction.calls[1].method, 'editReply');
  assert.equal(depositInteraction.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  assert.match(
    panelText(depositInteraction.calls[1].payload.components[0]),
    /Deposit Ticket Opened/,
  );

  const gameInteraction = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(gameInteraction);
  assert.deepEqual(gameInteraction.calls[0], { method: 'deferReply', payload: {} });
  const gameConfirm = gameInteraction.calls[1].payload.components[0];
  assert.equal(gameInteraction.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  assert.match(panelText(gameConfirm), /Confirm Bet/);
  assert.match(panelText(gameConfirm), /Normal channel/);
  assert.match(panelText(gameConfirm), /R\$ 100/);
  assert.equal(state.wallet.balance, 1000);
  const confirmButton = buttonsIn(gameConfirm).find((button) => button.label === 'Confirm Bet');
  assert.ok(confirmButton);

  const confirmInteraction = makeButtonInteraction(confirmButton.custom_id);
  confirmInteraction.channel = gameInteraction.channel;
  await handler(confirmInteraction);
  assert.deepEqual(confirmInteraction.calls[0], { method: 'deferUpdate', payload: {} });
  assert.equal(confirmInteraction.calls[1].method, 'editReply');
  assert.match(
    panelText(confirmInteraction.calls[1].payload.components[0]),
    /Game Started/,
  );
  assert.equal(rooms.channel.sent.length, 0);
  assert.deepEqual(rooms.state.completed, []);
  const channelMessages = gameInteraction.channel.sent;
  assert.equal(channelMessages.length, 1);
  assert.equal(channelMessages[0].payloads[0].flags, MessageFlags.IsComponentsV2);
  assert.equal(channelMessages[0].edits.length, 3);
  assert.match(panelText(channelMessages[0].payloads[0].components[0]), /Flipping/);
  assert.ok(
    [WIN_COLOR, LOSS_COLOR].includes(
      channelMessages[0].edits[2].components[0].toJSON().accent_color,
    ),
  );
  assert.match(panelText(channelMessages[0].edits[2].components[0]), /Outcome/);
  assert.ok(state.wallet.balance === 900 || state.wallet.balance === 1095);

  rooms = makeRoomsStub();
  const limboHandler = createInteractionHandler({
    store: {
      getWallet: async () => ({ ...state.wallet }),
      updateWallet: async (guildId, userId, mutate) => {
        const copy = { ...state.wallet };
        const result = mutate(copy);
        state.wallet = copy;
        return { wallet: { ...copy }, result };
      },
    },
    tickets: {},
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });
  const balanceBefore = state.wallet.balance;
  const limboInteraction = makeCommandInteraction('limbo', { amount: 100, target: 2 });
  await limboHandler(limboInteraction);
  assert.deepEqual(limboInteraction.calls[0], { method: 'deferReply', payload: {} });
  assert.match(panelText(limboInteraction.calls[1].payload.components[0]), /Confirm Bet/);
  const limboConfirmButton = buttonsIn(limboInteraction.calls[1].payload.components[0]).find(
    (button) => button.label === 'Confirm Bet',
  );
  const limboConfirm = makeButtonInteraction(limboConfirmButton.custom_id);
  limboConfirm.channel = limboInteraction.channel;
  await limboHandler(limboConfirm);
  const limboMessages = limboInteraction.channel.sent;
  assert.equal(limboMessages.length, 1);
  assert.equal(limboMessages[0].edits.length, 3);
  assert.match(panelText(limboMessages[0].payloads[0].components[0]), /Rolling/);
  assert.match(panelText(limboMessages[0].edits[2].components[0]), /You aimed for/);
  assert.ok(
    [WIN_COLOR, LOSS_COLOR].includes(
      limboMessages[0].edits[2].components[0].toJSON().accent_color,
    ),
  );
  assert.notEqual(state.wallet.balance, balanceBefore);
  assert.ok(ROOM_PLANS.length >= 4);
});

test('game results use green for wins, red for losses, and purple for pushes', () => {
  assert.equal(formatMultiplier(2), '2.00×');
  assert.equal(WIN_COLOR, 0x22c55e);
  assert.equal(LOSS_COLOR, 0xef4444);

  const result = (outcome) =>
    gameResultPanel({
      title: 'Dice',
      quote: ['You picked **4** and rolled **4**.'],
      fields: [{ label: 'Your pick', value: '**4**' }],
      amount: 100,
      payout: 600,
      balance: 1500,
      outcome,
    }).toJSON();
  assert.equal(result('win').accent_color, WIN_COLOR);
  assert.equal(result('loss').accent_color, LOSS_COLOR);
  assert.equal(result('push').accent_color, BRAND_COLOR);

  const player = [card('10', 'Spades'), card('7', 'Hearts')];
  const dealer = [card('9', 'Clubs'), card('8', 'Diamonds')];
  const blackjack = (overrides = {}) =>
    blackjackPanel({
      gameId: 'bj_1',
      ownerId: '123456789012345678',
      amount: 100,
      player,
      dealer,
      expiresAt: 1_800_000_000_000,
      ...overrides,
    });

  const activeBlackjack = blackjack();
  assert.equal(activeBlackjack.toJSON().accent_color, BRAND_COLOR);
  assert.deepEqual(
    buttonsIn(activeBlackjack).map((button) => button.label),
    ['Hit', 'Stand'],
  );
  assert.equal(buttonsIn(activeBlackjack)[0].custom_id, 'blackjack:hit:bj_1');
  assert.equal(buttonsIn(activeBlackjack)[1].custom_id, 'blackjack:stand:bj_1');
  assert.match(panelText(activeBlackjack), /10 of Spades \+ 7 of Hearts/);
  assert.match(panelText(activeBlackjack), /9 of Clubs \+ Hidden/);

  const wonBlackjack = blackjack({
    revealDealer: true,
    outcome: 'win',
    payout: 200,
    balance: 1100,
    quote: ['You win. The dealer busted.'],
  });
  assert.equal(wonBlackjack.toJSON().accent_color, WIN_COLOR);
  assert.equal(buttonsIn(wonBlackjack).length, 1);
  assert.equal(buttonsIn(wonBlackjack)[0].label, 'Provably Fair');
  assert.match(panelText(wonBlackjack), /9 of Clubs \+ 8 of Diamonds/);
  assert.equal(
    blackjack({ outcome: 'loss', payout: 0, balance: 900 }).toJSON().accent_color,
    LOSS_COLOR,
  );
  assert.equal(
    blackjack({ outcome: 'push', payout: 100, balance: 1000 }).toJSON().accent_color,
    BRAND_COLOR,
  );

  const activeMines = minesActivePanel({
    gameId: 'ms_1',
    ownerId: '123456789012345678',
    amount: 100,
    mineCount: 3,
    revealed: [],
    safePicks: 0,
    multiplier: 1,
    cashoutValue: 100,
    expiresAt: 1_800_000_000_000,
  });
  const activeMinesJson = activeMines.toJSON();
  assert.equal(activeMinesJson.accent_color, BRAND_COLOR);
  assert.ok(countComponents(activeMinesJson) <= 40);
  const mineButtons = buttonsIn(activeMines);
  assert.equal(mineButtons.length, 26);
  assert.equal(mineButtons[0].custom_id, 'mines:reveal:ms_1:0');
  const cashout = mineButtons.find((button) => button.custom_id === 'mines:cashout:ms_1');
  assert.equal(cashout.label, 'Cash Out');
  assert.equal(cashout.disabled, true);

  const wonMines = minesResultPanel({
    amount: 100,
    mineCount: 3,
    revealed: [1, 3],
    mines: new Set([0, 2, 4]),
    outcome: 'win',
    payout: 125,
    balance: 1025,
    safePicks: 2,
    multiplier: 1.25,
    quote: ['You cashed out.'],
  });
  assert.equal(wonMines.toJSON().accent_color, WIN_COLOR);
  assert.equal(buttonsIn(wonMines).length, 26);
  assert.ok(
    buttonsIn(wonMines)
      .filter((button) => button.custom_id !== 'fair:show')
      .every((button) => button.disabled === true),
  );
  assert.ok(buttonsIn(wonMines).every((button) => button.label !== '💣'));
  assert.ok(buttonsIn(wonMines).some((button) => button.label === 'Provably Fair'));


  const lostMines = minesResultPanel({
    amount: 100,
    mineCount: 3,
    revealed: [1],
    mines: new Set([0, 2, 4]),
    outcome: 'loss',
    payout: 0,
    balance: 900,
    safePicks: 1,
    multiplier: 0,
    quote: ['You hit a mine on tile **1**.'],
  });
  assert.equal(lostMines.toJSON().accent_color, LOSS_COLOR);
  assert.equal(buttonsIn(lostMines).filter((button) => button.label === '💣').length, 3);
  assert.equal(
    buttonsIn(lostMines).filter((button) => button.style === ButtonStyle.Danger).length,
    3,
  );
  assert.equal(expiredGamePanel('Mines').toJSON().accent_color, LOSS_COLOR);

  for (const panel of [activeBlackjack, wonBlackjack, activeMines, wonMines]) {
    assert.doesNotMatch(JSON.stringify(panel.toJSON()), EMOJI_PATTERN);
  }
});

test('ticket topics parse owner and expiry, and ignore other topics', () => {
  assert.deepEqual(parseTicketTopic('bloxvault:ticket:123456789012345678:1700000000000'), {
    userId: '123456789012345678',
    expiresAt: 1_700_000_000_000,
  });
  assert.equal(parseTicketTopic('some other topic'), null);
  assert.equal(parseTicketTopic(null), null);
  assert.equal(typeof createInteractionHandler, 'function');
});

test('account command shows a dashboard with balance, profit and loss, room, and buttons', async () => {
  const state = {
    wallet: {
      balance: 1200,
      totalWagered: 500,
      totalWon: 300,
      netProfit: 150,
      gamesPlayed: 10,
      wins: 5,
    },
  };
  const rooms = makeRoomsStub();
  rooms.state.owned = {
    channelId: '900000000000000005',
    guildId: '900000000000000002',
    ownerId: '111111111111111111',
    plan: 'games',
    gamesLeft: 3,
    expiresAt: 0,
    members: new Set(),
  };
  const handler = createInteractionHandler({
    store: {
      getWallet: async () => ({ ...state.wallet }),
      updateWallet: async (guildId, userId, mutate) => {
        const copy = { ...state.wallet };
        const result = mutate(copy);
        state.wallet = copy;
        return { wallet: { ...copy }, result };
      },
    },
    tickets: {
      openTicket: async () => ({
        channel: { id: '123456789012345678' },
        expiresAt: 1_800_000_000_000,
        existing: false,
      }),
    },
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });

  const interaction = makeCommandInteraction('account');
  interaction.user = {
    id: '111111111111111111',
    username: 'Test User',
    displayAvatarURL: () => 'https://cdn.example.com/avatar.png',
  };
  interaction.member = { displayName: 'Akhil' };
  await handler(interaction);
  assert.deepEqual(interaction.calls[0], { method: 'deferReply', payload: {} });
  assert.equal(interaction.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const panel = interaction.calls[1].payload.components[0];
  const text = panelText(panel);
  assert.match(text, /# Account/);
  assert.match(text, /Akhil/);
  assert.match(text, /## R\$ 1,200/);
  assert.match(text, /\*\*Overall P\/L\*\* · \*\*\+R\$ 150\*\*/);
  assert.match(text, /\*\*Active coin\*\* · \*\*Robux\*\* · RBX · Cash/);
  assert.match(text, /<#900000000000000005> · \*\*3\*\* games left/);
  const accountButtons = buttonsIn(panel);
  assert.deepEqual(
    accountButtons.map((button) => button.label),
    ['Wallet', 'Deposit', 'My Room'],
  );
  assert.equal(accountButtons[1].style, ButtonStyle.Primary);

  const deposit = makeButtonInteraction('account:deposit');
  await handler(deposit);
  assert.equal(deposit.calls[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(panelText(deposit.calls[1].payload.components[0]), /Deposit Ticket Opened/);
});

test('keep-alive pings the health endpoint on a timer and stops cleanly', async () => {
  const calls = [];
  const stop = startKeepAlive({
    url: 'https://bot.example.com/',
    intervalMs: 15,
    logger: silentLogger,
    fetchImpl: async (target) => {
      calls.push(target);
      return { ok: true, status: 200 };
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  stop();
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((target) => target === 'https://bot.example.com/health'));
  const noop = startKeepAlive({ url: '', logger: silentLogger });
  noop();
});

test('health server reports bot status for Render checks', async (t) => {
  const server = startHealthServer({
    port: 0,
    getBotStatus: () => 'online',
    logger: silentLogger,
  });
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.bot, 'online');

  const missing = await fetch(`http://127.0.0.1:${address.port}/nope`);
  assert.equal(missing.status, 404);
});
