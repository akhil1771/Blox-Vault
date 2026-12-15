import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, Collection, MessageFlags } from 'discord.js';
import { createInteractionHandler } from '../src/interactions.js';
import { hashServerSeed } from '../src/fair.js';
import {
  ROOM_PLANS,
  RoomManager,
  findRoomPlan,
  parseRoomTopic,
  roomFeeForBet,
  roomTopic,
} from '../src/rooms.js';
import {
  BRAND_COLOR,
  accountPanel,
  betCancelPanel,
  betConfirmPanel,
  betExpiredPanel,
  errorPanel,
  gameStartedPanel,
  roomAddMemberPanel,
  roomBuyPanel,
  roomClosedPanel,
  roomManagePanel,
  roomRemoveMemberPanel,
  walletPanel,
} from '../src/ui.js';

const silentLogger = { log() {}, warn() {}, error() {} };
const EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
const EMOJI_PATTERN = /\p{Extended_Pictographic}|\uFE0F/u;

function panelText(component) {
  return findComponents(component, 10)
    .map((child) => child.content)
    .join('\n');
}

function findComponents(node, type) {
  const json = node?.toJSON ? node.toJSON() : node;
  const found = [];
  const visit = (value) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object') {
      return;
    }
    if (value.type === type) {
      found.push(value);
    }
    visit(value.components ?? []);
  };
  visit(json);
  return found;
}

function buttonsIn(component) {
  return component
    .toJSON()
    .components.filter((child) => child.type === 1)
    .flatMap((row) => row.components)
    .filter((child) => child.type === 2);
}

function createStore(initialBalance = 1000) {
  const state = {
    wallet: {
      balance: initialBalance,
      totalWagered: 0,
      totalWon: 0,
      gamesPlayed: 0,
      wins: 0,
    },
  };
  return {
    state,
    async getWallet() {
      return { ...state.wallet };
    },
    async updateWallet(guildId, userId, mutate) {
      const copy = { ...state.wallet };
      const result = mutate(copy);
      state.wallet = copy;
      return { wallet: { ...copy }, result };
    },
  };
}

function createRoomsStub() {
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
  const state = { owned: null, completed: [], closed: [], single: null };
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
      state.single = room;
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
      if (state.owned?.channelId === room.channelId) {
        state.owned = null;
      }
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

function makeNormalChannel() {
  return {
    id: '900000000000000010',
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
}

function makeCommandInteraction(commandName, options = {}, userOverrides = {}) {
  const channel = makeNormalChannel();
  return {
    commandName,
    guildId: '900000000000000002',
    guild: { id: '900000000000000002' },
    channelId: channel.id,
    channel,
    user: {
      id: '111111111111111111',
      username: 'Test User',
      displayAvatarURL: () => 'https://cdn.example.com/avatar.png',
      ...userOverrides,
    },
    member: { displayName: userOverrides.displayName ?? 'Test User' },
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
    isUserSelectMenu: () => false,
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

function makeComponentInteraction(customId, userId, { values = [], kind = 'button' } = {}) {
  return {
    customId,
    values,
    guildId: '900000000000000002',
    guild: { id: '900000000000000002' },
    client: { user: { id: '999999999999999999' } },
    user: {
      id: userId,
      username: 'Test User',
      displayAvatarURL: () => 'https://cdn.example.com/avatar.png',
    },
    member: { displayName: 'Test User' },
    deferred: false,
    replied: false,
    calls: [],
    isChatInputCommand: () => false,
    isStringSelectMenu: () => kind === 'string',
    isUserSelectMenu: () => kind === 'user',
    isButton: () => kind === 'button',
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

function createRoomHarness() {
  const channels = new Collection();
  const guilds = new Collection();
  let nextId = 1000;

  const client = {
    user: { id: '999999999999999999' },
    channels: {
      cache: new Collection(),
      fetch: async (id) => client.channels.cache.get(id) ?? null,
    },
    guilds: {
      cache: guilds,
      fetch: async (id) => guilds.get(id) ?? null,
    },
  };

  function makeOverwriteManager(initial = []) {
    const cache = new Collection();
    const store = (id, allow) => cache.set(id, { id, allow: new Set(allow ?? []) });
    for (const item of initial) {
      store(item.id, item.allow);
    }
    return {
      cache,
      async edit(id, allow) {
        store(id, allow);
      },
      async delete(id) {
        cache.delete(id);
      },
    };
  }

  const category = {
    id: '900000000000000001',
    name: 'Gambling Rooms',
    type: ChannelType.GuildCategory,
    children: {
      get cache() {
        return channels.filter((channel) => channel.parentId === category.id);
      },
    },
  };

  const guild = {
    id: '900000000000000002',
    channels: {
      cache: channels,
      fetch: async (id) => channels.get(id) ?? null,
      create: async (options) => {
        const id = String(nextId);
        nextId += 1;
        const channel = {
          id,
          name: options.name,
          type: options.type,
          parentId: options.parent ?? null,
          topic: options.topic ?? null,
          deleted: false,
          permissionOverwrites:
            options.type === ChannelType.GuildText
              ? makeOverwriteManager(options.permissionOverwrites)
              : null,
          async setTopic(topic) {
            channel.topic = topic;
          },
          async delete() {
            channel.deleted = true;
            channels.delete(id);
            client.channels.cache.delete(id);
          },
        };
        channels.set(id, channel);
        client.channels.cache.set(id, channel);
        return channel;
      },
    },
  };

  channels.set(category.id, category);
  client.channels.cache.set(category.id, category);
  guilds.set(guild.id, guild);

  return { client, guild, channels };
}

function makeRoomManager(client) {
  return new RoomManager({
    client,
    config: { guildId: '900000000000000002', roomCategoryId: null },
    logger: silentLogger,
  });
}

test('room plans, single-game fee, and room topics follow the pricing rules', () => {
  assert.deepEqual(
    ROOM_PLANS.map((plan) => [plan.label, plan.price]),
    [
      ['5 Games', 25],
      ['25 Games', 75],
      ['1 Day', 50],
      ['1 Week', 250],
    ],
  );
  assert.equal(findRoomPlan('games:5').games, 5);
  assert.equal(findRoomPlan('time:7').days, 7);
  assert.equal(findRoomPlan('missing'), null);
  assert.equal(roomFeeForBet(100), 5);
  assert.equal(roomFeeForBet(250), 13);
  assert.equal(roomFeeForBet(55), 3);
  assert.equal(roomFeeForBet(1), 1);

  const topic = roomTopic({
    ownerId: '111111111111111111',
    plan: 'games',
    expiresAt: 0,
    gamesLeft: 5,
  });
  assert.deepEqual(parseRoomTopic(topic), {
    ownerId: '111111111111111111',
    plan: 'games',
    expiresAt: 0,
    gamesLeft: 5,
  });
  assert.equal(parseRoomTopic('other'), null);
});

test('room manager creates private rooms, charges single-game use, and closes used rooms', async () => {
  const { client, guild, channels } = createRoomHarness();
  const manager = makeRoomManager(client);
  const owner = { id: '111111111111111111', username: 'Room Owner' };
  const friendId = '222222222222222222';

  const preview = await manager.preview(guild.id, owner.id, 100);
  assert.equal(preview.room, null);
  assert.equal(preview.fee, 5);

  const singleUse = await manager.ensureRoom(guild, owner, 100);
  assert.equal(singleUse.created, true);
  assert.equal(singleUse.fee, 5);
  assert.equal(singleUse.room.plan, 'single');
  const singleChannel = channels.get(singleUse.room.channelId);
  assert.equal(singleChannel.name, 'room-room-owner');
  assert.equal(singleChannel.type, ChannelType.GuildText);
  assert.ok(singleChannel.permissionOverwrites.cache.has(owner.id));
  assert.equal(singleChannel.permissionOverwrites.cache.has(friendId), false);
  assert.equal(singleChannel.topic.startsWith(`bloxvault:room:${owner.id}:single:`), true);

  await manager.completeGame(singleUse.room.channelId);
  assert.equal(await manager.findOwnedRoom(guild.id, owner.id), null);
  await manager.closeRoom(singleUse.room, 'test cleanup', 0);
  assert.equal(singleChannel.deleted, true);

  const room = await manager.buyRoom(guild, owner, 'games:5');
  assert.equal(room.plan, 'games');
  assert.equal(room.gamesLeft, 5);
  const roomChannel = channels.get(room.channelId);
  assert.equal(parseRoomTopic(roomChannel.topic).gamesLeft, 5);

  const ownedPreview = await manager.preview(guild.id, owner.id, 100);
  assert.equal(ownedPreview.room.channelId, room.channelId);
  assert.equal(ownedPreview.fee, 0);

  await manager.addMember(room, friendId);
  assert.deepEqual(manager.membersOf(room), [friendId]);
  assert.equal(roomChannel.permissionOverwrites.cache.has(friendId), true);
  await manager.removeMember(room, friendId);
  assert.deepEqual(manager.membersOf(room), []);
  assert.equal(roomChannel.permissionOverwrites.cache.has(friendId), false);

  await manager.completeGame(room.channelId);
  assert.equal(room.gamesLeft, 4);
  assert.equal(parseRoomTopic(roomChannel.topic).gamesLeft, 4);

  for (let index = 0; index < 4; index += 1) {
    await manager.completeGame(room.channelId);
  }
  assert.equal(room.gamesLeft, 0);
  assert.equal(await manager.findOwnedRoom(guild.id, owner.id), null);
  await manager.closeRoom(room, 'test cleanup', 0);
  assert.equal(roomChannel.deleted, true);

  const timeRoom = await manager.buyRoom(guild, owner, 'time:1');
  assert.equal(timeRoom.plan, 'time');
  assert.ok(timeRoom.expiresAt > Date.now() + 23 * 60 * 60_000);
  await manager.closeRoom(timeRoom, 'test done', 0);

  const restored = makeRoomManager(client);
  const expiring = await manager.buyRoom(guild, owner, 'time:1');
  const expiringChannel = channels.get(expiring.channelId);
  expiringChannel.topic = roomTopic({
    ownerId: owner.id,
    plan: 'time',
    expiresAt: Date.now() - 1000,
    gamesLeft: 0,
  });
  await restored.restoreRooms();
  assert.equal(expiringChannel.deleted, true);
  manager.shutdown();
  restored.shutdown();
});

test('wallet shows the profile picture, name, and deposit and room buttons', async () => {
  const store = createStore(1000);
  const rooms = createRoomsStub();
  const handler = createInteractionHandler({
    store,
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

  const walletInteraction = makeCommandInteraction('wallet', {}, { displayName: 'Akhil' });
  await handler(walletInteraction);
  const panel = walletInteraction.calls[1].payload.components[0];
  const json = panel.toJSON();
  assert.equal(json.accent_color, BRAND_COLOR);
  const sections = findComponents(panel, 9);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].accessory.type, 11);
  assert.equal(sections[0].accessory.media.url, 'https://cdn.example.com/avatar.png');
  assert.match(panelText(panel), /Akhil/);
  assert.match(panelText(panel), /R\$ 1,000/);
  const labels = buttonsIn(panel).map((button) => button.label);
  assert.deepEqual(labels, ['Deposit', 'My Room']);
  assert.equal(buttonsIn(panel)[0].style, 1);

  const depositClick = makeComponentInteraction('wallet:deposit', '111111111111111111');
  await handler(depositClick);
  assert.equal(depositClick.calls[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(panelText(depositClick.calls[1].payload.components[0]), /Deposit Ticket Opened/);

  const roomClick = makeComponentInteraction('wallet:room', '111111111111111111');
  await handler(roomClick);
  assert.match(panelText(roomClick.calls[1].payload.components[0]), /Buy a Private Room/);
});

test('bet confirmation plays in the normal channel by default, and the room option uses a 5% room fee', async () => {
  const store = createStore(1000);
  const rooms = createRoomsStub();
  const handler = createInteractionHandler({
    store,
    tickets: {},
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });

  const start = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(start);
  const confirmPanel = start.calls[1].payload.components[0];
  assert.match(panelText(confirmPanel), /Confirm Bet/);
  assert.match(panelText(confirmPanel), /\*\*Play area\*\* · \*\*Normal channel\*\* · no room fee/);
  assert.match(panelText(confirmPanel), /\*\*Total charge\*\* · \*\*R\$ 100\*\*/);
  const confirmButton = buttonsIn(confirmPanel).find((button) => button.label === 'Confirm Bet');
  const cancelButton = buttonsIn(confirmPanel).find((button) => button.label === 'Cancel');
  const roomButton = buttonsIn(confirmPanel).find((button) => button.label === 'Play in Room');
  assert.ok(confirmButton);
  assert.ok(cancelButton);
  assert.ok(roomButton);

  const intruder = makeComponentInteraction(confirmButton.custom_id, '222222222222222222');
  await handler(intruder);
  assert.equal(intruder.calls[0].method, 'reply');
  assert.equal(intruder.calls[0].payload.flags, EPHEMERAL_FLAGS);
  assert.match(panelText(intruder.calls[0].payload.components[0]), /Not Your Bet/);
  assert.equal(store.state.wallet.balance, 1000);

  const cancel = makeComponentInteraction(cancelButton.custom_id, '111111111111111111');
  await handler(cancel);
  assert.equal(cancel.calls[0].method, 'deferUpdate');
  assert.match(panelText(cancel.calls[1].payload.components[0]), /Bet Cancelled/);
  assert.equal(store.state.wallet.balance, 1000);
  assert.equal(rooms.channel.sent.length, 0);

  const channelStart = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(channelStart);
  const channelConfirmButton = buttonsIn(channelStart.calls[1].payload.components[0]).find(
    (button) => button.label === 'Confirm Bet',
  );
  const channelConfirm = makeComponentInteraction(
    channelConfirmButton.custom_id,
    '111111111111111111',
  );
  channelConfirm.channel = channelStart.channel;
  await handler(channelConfirm);
  assert.equal(rooms.channel.sent.length, 0);
  assert.deepEqual(rooms.state.completed, []);
  assert.equal(channelStart.channel.sent.length, 1);
  assert.equal(channelStart.channel.sent[0].edits.length, 3);
  assert.match(panelText(channelConfirm.calls[1].payload.components[0]), /Game Started/);
  assert.match(panelText(channelConfirm.calls[1].payload.components[0]), /Normal channel/);
  assert.ok(store.state.wallet.balance === 900 || store.state.wallet.balance === 1095);

  store.state.wallet.balance = 1000;
  const roomStart = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(roomStart);
  const roomPanel = roomStart.calls[1].payload.components[0];
  const roomToggle = makeComponentInteraction(
    buttonsIn(roomPanel).find((button) => button.label === 'Play in Room').custom_id,
    '111111111111111111',
  );
  await handler(roomToggle);
  assert.equal(roomToggle.calls[0].method, 'deferUpdate');
  const toggled = roomToggle.calls[1].payload.components[0];
  assert.match(
    panelText(toggled),
    /\*\*Play area\*\* · \*\*Private room\*\* · \*\*R\$ 5\*\* · 5% of bet \(one game\)/,
  );
  assert.match(panelText(toggled), /\*\*Total charge\*\* · \*\*R\$ 105\*\*/);
  assert.ok(buttonsIn(toggled).find((button) => button.label === 'Play in Channel'));
  const roomConfirm = makeComponentInteraction(
    buttonsIn(toggled).find((button) => button.label === 'Confirm Bet').custom_id,
    '111111111111111111',
  );
  roomConfirm.channel = roomStart.channel;
  await handler(roomConfirm);
  assert.equal(rooms.channel.sent.length, 1);
  assert.deepEqual(rooms.state.completed, [rooms.channel.id]);
  assert.ok(store.state.wallet.balance === 895 || store.state.wallet.balance === 1090);
  assert.match(panelText(roomConfirm.calls[1].payload.components[0]), /5% of bet/);

  store.state.wallet.balance = 1000;
  rooms.state.owned = {
    channelId: rooms.channel.id,
    guildId: '900000000000000002',
    ownerId: '111111111111111111',
    plan: 'games',
    gamesLeft: 2,
    expiresAt: 0,
    members: new Set(),
  };
  const ownedStart = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(ownedStart);
  const ownedPanel = ownedStart.calls[1].payload.components[0];
  assert.match(panelText(ownedPanel), /Normal channel/);
  const ownedToggle = makeComponentInteraction(
    buttonsIn(ownedPanel).find((button) => button.label === 'Play in Room').custom_id,
    '111111111111111111',
  );
  await handler(ownedToggle);
  const ownedToggled = ownedToggle.calls[1].payload.components[0];
  assert.match(panelText(ownedToggled), /Included · \*\*2\*\* games left/);
  assert.match(panelText(ownedToggled), /\*\*Total charge\*\* · \*\*R\$ 100\*\*/);
  const ownedConfirmButton = buttonsIn(ownedToggled).find(
    (button) => button.label === 'Confirm Bet',
  );
  const ownedConfirm = makeComponentInteraction(
    ownedConfirmButton.custom_id,
    '111111111111111111',
  );
  ownedConfirm.channel = ownedStart.channel;
  await handler(ownedConfirm);
  assert.equal(rooms.state.owned.gamesLeft, 1);
  assert.deepEqual(rooms.state.completed, [rooms.channel.id, rooms.channel.id]);
  assert.ok(store.state.wallet.balance === 900 || store.state.wallet.balance === 1095);
  assert.match(panelText(ownedConfirm.calls[1].payload.components[0]), /Game Started/);
});

test('transfer sends Robux between members and rejects invalid transfers', async () => {
  const wallets = new Map();
  const get = (id) =>
    wallets.get(id) ?? {
      balance: 1000,
      totalWagered: 0,
      totalWon: 0,
      netProfit: 0,
      gamesPlayed: 0,
      wins: 0,
    };
  const store = {
    async getWallet(guildId, userId) {
      return { ...get(userId) };
    },
    async updateWallet(guildId, userId, mutate) {
      const copy = { ...get(userId) };
      const result = mutate(copy);
      wallets.set(userId, copy);
      return { wallet: { ...copy }, result };
    },
  };
  const senderId = '111111111111111111';
  const friendId = '222222222222222222';
  const guild = {
    id: '900000000000000002',
    members: { fetch: async (id) => (id === friendId ? { id } : null) },
  };
  const handler = createInteractionHandler({
    store,
    tickets: {},
    rooms: createRoomsStub(),
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });

  const start = makeCommandInteraction('transfer', {
    user: { id: friendId, bot: false },
    amount: 250,
  });
  start.guild = guild;
  await handler(start);
  assert.deepEqual(start.calls[0], { method: 'deferReply', payload: {} });
  assert.match(panelText(start.calls[1].payload.components[0]), /Transfer Sent/);
  assert.match(panelText(start.calls[1].payload.components[0]), /R\$ 250/);
  assert.equal(get(senderId).balance, 750);
  assert.equal(get(friendId).balance, 1250);
  assert.equal(get(senderId).netProfit, 0);

  const tooMuch = makeCommandInteraction('transfer', {
    user: { id: friendId, bot: false },
    amount: 5000,
  });
  tooMuch.guild = guild;
  await handler(tooMuch);
  assert.match(panelText(tooMuch.calls[1].payload.components[0]), /Not Enough Robux/);
  assert.equal(get(senderId).balance, 750);

  const self = makeCommandInteraction('transfer', {
    user: { id: senderId, bot: false },
    amount: 10,
  });
  self.guild = guild;
  await handler(self);
  assert.match(
    panelText(self.calls[1].payload.components[0]),
    /cannot transfer Robux to yourself/,
  );

  const bot = makeCommandInteraction('transfer', {
    user: { id: '999999999999999999', bot: true },
    amount: 10,
  });
  bot.guild = guild;
  await handler(bot);
  assert.match(panelText(bot.calls[1].payload.components[0]), /cannot transfer Robux to a bot/);

  const outsider = makeCommandInteraction('transfer', {
    user: { id: '333333333333333333', bot: false },
    amount: 10,
  });
  outsider.guild = guild;
  await handler(outsider);
  assert.match(panelText(outsider.calls[1].payload.components[0]), /Member Not Found/);
});

test('provably fair verification commits a seed hash and reveals the seed after the game', async () => {
  const store = createStore(1000);
  const rooms = createRoomsStub();
  const handler = createInteractionHandler({
    store,
    tickets: {},
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });

  const fairCommand = makeCommandInteraction('fair', { seed: '  akhil-seed  ' });
  await handler(fairCommand);
  assert.deepEqual(fairCommand.calls[0], { method: 'deferReply', payload: {} });
  assert.equal(store.state.wallet.clientSeed, 'akhil-seed');
  const fairText = panelText(fairCommand.calls[1].payload.components[0]);
  assert.match(fairText, /Provably Fair/);
  assert.match(fairText, /Client seed saved/);
  assert.match(fairText, /akhil-seed/);
  assert.match(fairText, /HMAC-SHA256/);

  const invalid = makeCommandInteraction('fair', { seed: '   ' });
  await handler(invalid);
  assert.match(panelText(invalid.calls[1].payload.components[0]), /Invalid Seed/);

  const start = makeCommandInteraction('coinflip', { amount: 100, choice: 'heads' });
  await handler(start);
  const confirmPanel = start.calls[1].payload.components[0];
  const confirmText = panelText(confirmPanel);
  assert.match(confirmText, /Provably fair/);
  const hashMatch = /Server seed hash\*\* · `([0-9a-f]{64})`/.exec(confirmText);
  assert.ok(hashMatch, 'missing server seed hash in confirm panel');
  const confirmButton = buttonsIn(confirmPanel).find((button) => button.label === 'Confirm Bet');
  const confirm = makeComponentInteraction(confirmButton.custom_id, '111111111111111111');
  confirm.channel = start.channel;
  await handler(confirm);
  const finalPanel = start.channel.sent[0].edits[2].components[0];
  const finalText = panelText(finalPanel);
  const seedMatch = /\*\*Server seed\*\* · `([0-9a-f]{64})`/.exec(finalText);
  assert.ok(seedMatch, 'missing revealed server seed in result panel');
  assert.equal(hashServerSeed(seedMatch[1]), hashMatch[1]);
  assert.match(finalText, /\*\*Client seed\*\* · `akhil-seed`/);
  assert.match(finalText, /\*\*Nonce\*\* · \*\*0\*\*/);
});

test('a room can be bought and managed with add, remove, and close dropdowns', async () => {
  const store = createStore(1000);
  const rooms = createRoomsStub();
  const handler = createInteractionHandler({
    store,
    tickets: {},
    rooms,
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
  });
  const ownerId = '111111111111111111';
  const friendId = '222222222222222222';

  const roomCommand = makeCommandInteraction('room');
  await handler(roomCommand);
  assert.equal(roomCommand.calls[0].payload.flags, MessageFlags.Ephemeral);
  const buyPanel = roomCommand.calls[1].payload.components[0];
  assert.match(panelText(buyPanel), /Buy a Private Room/);
  const buyMenu = findComponents(buyPanel, 3)[0];
  assert.equal(buyMenu.custom_id, `room:buy:${ownerId}`);
  assert.deepEqual(
    buyMenu.options.map((option) => option.value),
    ['games:5', 'games:25', 'time:1', 'time:7'],
  );
  assert.match(buyMenu.options[0].label, /5 Games · R\$ 25/);
  assert.match(buyMenu.options[2].label, /1 Day · R\$ 50/);
  assert.match(buyMenu.options[3].label, /1 Week · R\$ 250/);

  const buy = makeComponentInteraction(`room:buy:${ownerId}`, ownerId, {
    values: ['games:5'],
    kind: 'string',
  });
  await handler(buy);
  assert.equal(buy.calls[0].method, 'deferUpdate');
  assert.equal(store.state.wallet.balance, 975);
  assert.equal(rooms.state.owned.plan, 'games');
  assert.equal(rooms.state.owned.gamesLeft, 5);
  const managePanel = buy.calls[1].payload.components[0];
  assert.match(panelText(managePanel), /Your Private Room/);
  assert.match(panelText(managePanel), /Room purchased · 5 Games for \*\*R\$ 25\*\*/);
  const manageMenu = findComponents(managePanel, 3)[0];
  assert.equal(manageMenu.custom_id, `room:manage:${ownerId}`);
  assert.deepEqual(
    manageMenu.options.map((option) => option.label),
    ['Add Member', 'Remove Member', 'Close Room'],
  );

  const openAdd = makeComponentInteraction(`room:manage:${ownerId}`, ownerId, {
    values: ['add'],
    kind: 'string',
  });
  await handler(openAdd);
  const addPanel = openAdd.calls[1].payload.components[0];
  assert.match(panelText(addPanel), /Add Member/);
  const userSelect = findComponents(addPanel, 5)[0];
  assert.equal(userSelect.custom_id, `room:adduser:${ownerId}`);

  const addUser = makeComponentInteraction(`room:adduser:${ownerId}`, ownerId, {
    values: [friendId],
    kind: 'user',
  });
  await handler(addUser);
  assert.deepEqual(rooms.membersOf(rooms.state.owned), [friendId]);
  assert.match(
    panelText(addUser.calls[1].payload.components[0]),
    new RegExp(`<@${friendId}> was added to your room`),
  );

  const openRemove = makeComponentInteraction(`room:manage:${ownerId}`, ownerId, {
    values: ['remove'],
    kind: 'string',
  });
  await handler(openRemove);
  const removePanel = openRemove.calls[1].payload.components[0];
  assert.match(panelText(removePanel), /Remove Member/);
  const removeMenu = findComponents(removePanel, 3)[0];
  assert.equal(removeMenu.custom_id, `room:removepick:${ownerId}`);
  assert.deepEqual(
    removeMenu.options.map((option) => option.value),
    [friendId],
  );

  const removePick = makeComponentInteraction(`room:removepick:${ownerId}`, ownerId, {
    values: [friendId],
    kind: 'string',
  });
  await handler(removePick);
  assert.deepEqual(rooms.membersOf(rooms.state.owned), []);
  assert.match(
    panelText(removePick.calls[1].payload.components[0]),
    new RegExp(`<@${friendId}> was removed from your room`),
  );

  const closeSelect = makeComponentInteraction(`room:manage:${ownerId}`, ownerId, {
    values: ['close'],
    kind: 'string',
  });
  await handler(closeSelect);
  assert.deepEqual(rooms.state.closed, [rooms.channel.id]);
  assert.equal(rooms.state.owned, null);
  assert.match(panelText(closeSelect.calls[1].payload.components[0]), /Room Closed/);

  const intruder = makeComponentInteraction(`room:buy:${ownerId}`, friendId, {
    values: ['games:5'],
    kind: 'string',
  });
  await handler(intruder);
  assert.equal(intruder.calls[0].method, 'reply');
  assert.equal(intruder.calls[0].payload.flags, EPHEMERAL_FLAGS);
  assert.match(panelText(intruder.calls[0].payload.components[0]), /Not Your Room/);
});

test('new wallet, bet, and room panels are purple Components V2 cards with no emoji', () => {
  const ownerId = '111111111111111111';
  const room = {
    channelId: '900000000000000009',
    plan: 'games',
    gamesLeft: 3,
    expiresAt: 1_800_000_000_000,
    members: new Set(['222222222222222222']),
  };
  const panels = [
    accountPanel({
      wallet: {
        balance: 1000,
        totalWagered: 200,
        totalWon: 300,
        netProfit: -75,
        gamesPlayed: 4,
        wins: 2,
      },
      user: { displayName: 'Akhil', avatarUrl: 'https://cdn.example.com/avatar.png' },
      room,
    }),
    walletPanel(
      { balance: 1000, totalWagered: 200, totalWon: 300, gamesPlayed: 4, wins: 2 },
      { displayName: 'Akhil', avatarUrl: 'https://cdn.example.com/avatar.png' },
    ),
    betConfirmPanel({
      gameId: 'bet_1',
      ownerId,
      gameName: 'Coinflip',
      amount: 100,
      roomFee: 5,
      expiresAt: 1_800_000_000_000,
    }),
    betCancelPanel(),
    betExpiredPanel(),
    gameStartedPanel({ channelId: room.channelId, gameName: 'Coinflip', amount: 100, fee: 5 }),
    roomBuyPanel({ userId: ownerId }),
    roomManagePanel({ room, ownerId }),
    roomAddMemberPanel({ room, ownerId }),
    roomRemoveMemberPanel({
      room,
      ownerId,
      members: [{ id: '222222222222222222', name: 'Friend' }],
    }),
    roomClosedPanel(),
    errorPanel('Error', 'Something went wrong.'),
  ];

  for (const panel of panels) {
    const json = panel.toJSON();
    assert.equal(json.type, 17);
    assert.equal(json.accent_color, BRAND_COLOR);
    assert.doesNotMatch(JSON.stringify(json), EMOJI_PATTERN);
  }
});
