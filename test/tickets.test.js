import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, Collection, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { createInteractionHandler } from '../src/interactions.js';
import { TicketManager } from '../src/tickets.js';
import { BRAND_COLOR } from '../src/ui.js';

const silentLogger = { log() {}, warn() {}, error() {} };

function createHarness() {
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

  const category = {
    id: '900000000000000001',
    name: 'Deposit Tickets',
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
          permissionOverwrites: options.permissionOverwrites ?? [],
          sent: [],
          deleted: false,
          async send(payload) {
            channel.sent.push(payload);
            return { id: `${id}-message` };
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
    roles: {
      cache: new Collection(),
      fetch: async () => null,
    },
  };

  channels.set(category.id, category);
  client.channels.cache.set(category.id, category);
  guilds.set(guild.id, guild);

  return { client, guild, channels };
}

function makeManager(client) {
  return new TicketManager({
    client,
    config: {
      guildId: '900000000000000002',
      depositCategoryId: null,
      staffRoleId: null,
      ticketLifetimeMs: 60_000,
    },
    logger: silentLogger,
  });
}

test('deposit ticket creates a private channel, locks the menu to its owner, and reuses it', async () => {
  const { client, guild, channels } = createHarness();
  const manager = makeManager(client);

  const owner = { id: '111111111111111111', username: 'Test User' };
  const first = await manager.openTicket(guild, owner);

  assert.equal(first.existing, false);
  assert.equal(first.channel.name, 'deposit-test-user');
  assert.equal(first.channel.type, ChannelType.GuildText);
  assert.equal(first.channel.parentId, '900000000000000001');
  assert.equal(first.channel.topic, `bloxvault:ticket:${owner.id}:${first.expiresAt}`);

  const overwrites = first.channel.permissionOverwrites;
  const everyone = overwrites.find((item) => item.id === guild.id);
  const bot = overwrites.find((item) => item.id === client.user.id);
  const depositor = overwrites.find((item) => item.id === owner.id);
  assert.ok(everyone.deny.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(bot.allow.includes(PermissionFlagsBits.ManageChannels));
  assert.ok(depositor.allow.includes(PermissionFlagsBits.ViewChannel));

  const payload = first.channel.sent[0];
  const ticketEmbed = payload.embeds[0].toJSON();
  assert.equal(ticketEmbed.color, BRAND_COLOR);
  assert.match(ticketEmbed.description, /private deposit ticket/);
  assert.match(ticketEmbed.description, new RegExp(`<@${owner.id}>`));

  const menuRow = payload.components[0].toJSON();
  const closeRow = payload.components[1].toJSON();
  assert.equal(menuRow.components[0].custom_id, `deposit_amount:${owner.id}`);
  assert.equal(closeRow.components[0].custom_id, `ticket_close:${owner.id}`);

  const second = await manager.openTicket(guild, owner);
  assert.equal(second.existing, true);
  assert.equal(second.channel.id, first.channel.id);

  const other = { id: '222222222222222222', username: 'Other User' };
  const otherTicket = await manager.openTicket(guild, other);
  assert.equal(otherTicket.existing, false);
  assert.notEqual(otherTicket.channel.id, first.channel.id);

  const textChannels = channels.filter((channel) => channel.type === ChannelType.GuildText);
  assert.equal(textChannels.size, 2);
  assert.equal(channels.get(otherTicket.channel.id).permissionOverwrites.some((o) => o.id === owner.id), false);

  manager.shutdown();
});

test('expired deposit tickets are removed when tickets are restored', async () => {
  const { client, guild, channels } = createHarness();
  const manager = makeManager(client);
  const owner = { id: '111111111111111111', username: 'Test User' };
  const first = await manager.openTicket(guild, owner);

  first.channel.topic = `bloxvault:ticket:${owner.id}:${Date.now() - 1000}`;
  await manager.restoreTickets();

  assert.equal(channels.has(first.channel.id), false);
  assert.equal(first.channel.deleted, true);
  manager.shutdown();
});

test('only the depositor can use the amount menu; the owner sees the coming-soon reply', async () => {
  const handler = createInteractionHandler({
    store: {},
    tickets: {},
    config: { staffRoleId: null },
    logger: silentLogger,
  });
  const ownerId = '111111111111111111';

  function makeSelectInteraction(userId) {
    return {
      customId: `deposit_amount:${ownerId}`,
      values: ['500'],
      user: { id: userId },
      replyPayload: null,
      replied: false,
      deferred: false,
      isChatInputCommand: () => false,
      isStringSelectMenu: () => true,
      isButton: () => false,
      isMessageComponent: () => true,
      isRepliable: () => true,
      async reply(payload) {
        this.replyPayload = payload;
        this.replied = true;
      },
      async followUp() {},
      async editReply() {},
      async deferReply() {},
    };
  }

  const intruder = makeSelectInteraction('222222222222222222');
  await handler(intruder);
  assert.equal(intruder.replyPayload.flags, MessageFlags.Ephemeral);
  const intruderEmbed = intruder.replyPayload.embeds[0].toJSON();
  assert.equal(intruderEmbed.color, BRAND_COLOR);
  assert.match(intruderEmbed.description, new RegExp(`Only <@${ownerId}> can choose`));
  assert.doesNotMatch(intruderEmbed.description, /coming soon/i);

  const owner = makeSelectInteraction(ownerId);
  await handler(owner);
  assert.equal(owner.replyPayload.flags, MessageFlags.Ephemeral);
  const ownerEmbed = owner.replyPayload.embeds[0].toJSON();
  assert.equal(ownerEmbed.color, BRAND_COLOR);
  assert.match(ownerEmbed.description, /coming soon/i);
  assert.match(ownerEmbed.description, /R\$ 500/);
});
