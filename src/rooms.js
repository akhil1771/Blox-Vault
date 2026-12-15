import { ChannelType, PermissionFlagsBits } from 'discord.js';

const TOPIC_PREFIX = 'bloxvault:room:';
const TOPIC_PATTERN = /^bloxvault:room:(\d+):(single|games|time):(\d+):(\d+)$/;
const CATEGORY_NAME = 'Gambling Rooms';

export const SINGLE_ROOM_TTL_MS = 10 * 60_000;
export const SINGLE_ROOM_CLOSE_DELAY_MS = 8_000;
export const ROOM_CLOSE_DELAY_MS = 1_500;
export const MIN_ROOM_MEMBERS = 0;
export const MAX_ROOM_MEMBERS = 24;

export const ROOM_PLANS = Object.freeze([
  Object.freeze({
    key: 'games:5',
    type: 'games',
    games: 5,
    days: 0,
    price: 25,
    label: '5 Games',
    description: 'Room for 5 games',
  }),
  Object.freeze({
    key: 'games:25',
    type: 'games',
    games: 25,
    days: 0,
    price: 75,
    label: '25 Games',
    description: 'Room for 25 games',
  }),
  Object.freeze({
    key: 'time:1',
    type: 'time',
    games: 0,
    days: 1,
    price: 50,
    label: '1 Day',
    description: 'Room for 1 day',
  }),
  Object.freeze({
    key: 'time:7',
    type: 'time',
    games: 0,
    days: 7,
    price: 250,
    label: '1 Week',
    description: 'Room for 1 week',
  }),
]);

export function findRoomPlan(key) {
  return ROOM_PLANS.find((plan) => plan.key === key) ?? null;
}

// A room without an owned plan costs 5% of the bet for one game, rounded up.
export function roomFeeForBet(amount) {
  const value = Math.max(0, Math.trunc(Number(amount) || 0));
  return Math.max(1, Math.ceil((value * 5) / 100));
}

export function roomTopic({ ownerId, plan, expiresAt = 0, gamesLeft = 0 }) {
  return `${TOPIC_PREFIX}${ownerId}:${plan}:${Math.trunc(expiresAt)}:${gamesLeft}`;
}

export function parseRoomTopic(topic) {
  if (typeof topic !== 'string') {
    return null;
  }
  const match = TOPIC_PATTERN.exec(topic);
  if (!match) {
    return null;
  }
  return {
    ownerId: match[1],
    plan: match[2],
    expiresAt: Number(match[3]),
    gamesLeft: Number(match[4]),
  };
}

function roomName(user) {
  const source = user?.username ?? user?.displayName ?? '';
  const cleaned = String(source)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `room-${cleaned || `member-${user?.id ?? 'user'}`}`.slice(0, 100);
}

const BOT_ALLOW = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.ManageChannels,
];

const MEMBER_ALLOW = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
];

function overwriteAllowsView(overwrite) {
  const allow = overwrite?.allow;
  if (!allow) {
    return false;
  }
  if (typeof allow.has === 'function') {
    return allow.has(PermissionFlagsBits.ViewChannel);
  }
  if (Array.isArray(allow)) {
    return allow.includes(PermissionFlagsBits.ViewChannel);
  }
  return false;
}

export class RoomManager {
  #client;
  #logger;
  #guildId;
  #categoryId;
  #timers = new Map();
  #rooms = new Map();
  #queue = Promise.resolve();

  constructor({ client, config, logger = console }) {
    this.#client = client;
    this.#logger = logger;
    this.#guildId = config.guildId;
    this.#categoryId = config.roomCategoryId ?? null;
  }

  async restoreRooms() {
    return this.#exclusive(async () => {
      try {
        const guild =
          this.#client.guilds.cache.get(this.#guildId) ??
          (await this.#client.guilds.fetch(this.#guildId).catch(() => null));
        if (!guild) {
          return;
        }

        const category = await this.#resolveCategory(guild, { create: false });
        if (!category) {
          return;
        }

        for (const channel of category.children.cache.values()) {
          const info = parseRoomTopic(channel.topic);
          if (!info) {
            continue;
          }
          const now = Date.now();
          const expired =
            ((info.plan === 'time' || info.plan === 'single') && info.expiresAt <= now) ||
            (info.plan === 'games' && info.gamesLeft <= 0);
          if (expired) {
            await channel.delete('Expired gambling room').catch((error) => {
              this.#logger.warn(`[rooms] Could not delete expired room: ${error.message}`);
            });
            continue;
          }

          const members = new Set();
          const source = channel.permissionOverwrites?.cache;
          if (source && typeof source.forEach === 'function') {
            source.forEach((overwrite, id) => {
              if (
                id !== info.ownerId &&
                id !== guild.id &&
                id !== this.#client.user.id &&
                overwriteAllowsView(overwrite)
              ) {
                members.add(id);
              }
            });
          }

          this.#register({
            channelId: channel.id,
            guildId: guild.id,
            ownerId: info.ownerId,
            plan: info.plan,
            expiresAt: info.expiresAt,
            gamesLeft: info.gamesLeft,
            members,
          });
        }
      } catch (error) {
        this.#logger.error(`[rooms] Could not restore rooms: ${error.message}`);
      }
    });
  }

  async preview(guildId, ownerId, amount) {
    const room = await this.findOwnedRoom(guildId, ownerId);
    return { room, fee: room ? 0 : roomFeeForBet(amount) };
  }

  async findOwnedRoom(guildId, ownerId) {
    for (const room of [...this.#rooms.values()]) {
      if (room.guildId !== guildId || room.ownerId !== ownerId || room.plan === 'single') {
        continue;
      }
      if (room.plan === 'time' && room.expiresAt <= Date.now()) {
        await this.#removeAndDelete(room, 'Room expired');
        continue;
      }
      if (room.plan === 'games' && room.gamesLeft <= 0) {
        await this.#removeAndDelete(room, 'Room games used');
        continue;
      }
      const channel = await this.#fetchChannel(room.channelId);
      if (!channel) {
        this.#clearTimer(room.channelId);
        this.#rooms.delete(room.channelId);
        continue;
      }
      return room;
    }
    return null;
  }

  async ensureRoom(guild, user, amount) {
    const owned = await this.findOwnedRoom(guild.id, user.id);
    if (owned) {
      return { room: owned, created: false, fee: 0 };
    }

    const fee = roomFeeForBet(amount);
    const expiresAt = Date.now() + SINGLE_ROOM_TTL_MS;
    const channel = await this.#createChannel(guild, user, {
      ownerId: user.id,
      plan: 'single',
      expiresAt,
      gamesLeft: 1,
    });
    const room = this.#register({
      channelId: channel.id,
      guildId: guild.id,
      ownerId: user.id,
      plan: 'single',
      expiresAt,
      gamesLeft: 1,
      members: new Set(),
    });
    return { room, created: true, fee };
  }

  async buyRoom(guild, user, planKey) {
    const plan = findRoomPlan(planKey);
    if (!plan) {
      throw new Error('Unknown room plan.');
    }
    const owned = await this.findOwnedRoom(guild.id, user.id);
    if (owned) {
      throw new Error('You already own an active room.');
    }

    const expiresAt = plan.type === 'time' ? Date.now() + plan.days * 86_400_000 : 0;
    const gamesLeft = plan.type === 'games' ? plan.games : 0;
    const channel = await this.#createChannel(guild, user, {
      ownerId: user.id,
      plan: plan.type,
      expiresAt,
      gamesLeft,
    });
    return this.#register({
      channelId: channel.id,
      guildId: guild.id,
      ownerId: user.id,
      plan: plan.type,
      expiresAt,
      gamesLeft,
      members: new Set(),
    });
  }

  async addMember(room, userId) {
    if (!room.members.has(userId)) {
      const channel = await this.#fetchChannel(room.channelId);
      if (channel) {
        await channel.permissionOverwrites.edit(userId, MEMBER_ALLOW);
      }
      room.members.add(userId);
    }
    return room;
  }

  async removeMember(room, userId) {
    if (room.members.has(userId)) {
      room.members.delete(userId);
      const channel = await this.#fetchChannel(room.channelId);
      if (channel) {
        await channel.permissionOverwrites.delete(userId);
      }
    }
    return room;
  }

  membersOf(room) {
    return [...room.members];
  }

  async getChannel(room) {
    return this.#fetchChannel(room.channelId);
  }

  async completeGame(roomId) {
    const room = this.#rooms.get(roomId);
    if (!room) {
      return;
    }
    if (room.plan === 'single') {
      await this.closeRoom(room, 'Game finished', SINGLE_ROOM_CLOSE_DELAY_MS);
      return;
    }
    if (room.plan === 'games') {
      room.gamesLeft = Math.max(0, room.gamesLeft - 1);
      if (room.gamesLeft <= 0) {
        await this.closeRoom(room, 'Room games used', ROOM_CLOSE_DELAY_MS);
        return;
      }
      await this.#updateTopic(room);
    }
  }

  async closeRoom(room, reason = 'Room closed', delayMs = ROOM_CLOSE_DELAY_MS) {
    if (!room) {
      return;
    }
    const current = this.#rooms.get(room.channelId) ?? room;
    this.#clearTimer(current.channelId);
    this.#rooms.delete(current.channelId);

    if (delayMs <= 0) {
      await this.#deleteChannel(current.channelId, reason);
      return;
    }

    const timer = setTimeout(() => {
      this.#timers.delete(current.channelId);
      this.#deleteChannel(current.channelId, reason).catch((error) => {
        this.#logger.warn(`[rooms] Could not close room: ${error.message}`);
      });
    }, delayMs);
    timer.unref?.();
    this.#timers.set(current.channelId, timer);
  }

  shutdown() {
    for (const timer of this.#timers.values()) {
      clearTimeout(timer);
    }
    this.#timers.clear();
  }

  #exclusive(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  async #resolveCategory(guild, { create }) {
    if (this.#categoryId) {
      const configured =
        guild.channels.cache.get(this.#categoryId) ??
        (await guild.channels.fetch(this.#categoryId).catch(() => null));
      if (configured && configured.type === ChannelType.GuildCategory) {
        return configured;
      }
      if (!create) {
        return null;
      }
      throw new Error(
        `ROOM_CATEGORY_ID (${this.#categoryId}) is not a category channel in this server.`,
      );
    }

    const existing = guild.channels.cache.find(
      (channel) => channel.type === ChannelType.GuildCategory && channel.name === CATEGORY_NAME,
    );
    if (existing) {
      return existing;
    }
    if (!create) {
      return null;
    }

    return guild.channels.create({
      name: CATEGORY_NAME,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: this.#client.user.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels],
        },
      ],
    });
  }

  async #createChannel(guild, user, { ownerId, plan, expiresAt, gamesLeft }) {
    const category = await this.#resolveCategory(guild, { create: true });
    return guild.channels.create({
      name: roomName(user),
      type: ChannelType.GuildText,
      parent: category.id,
      topic: roomTopic({ ownerId, plan, expiresAt, gamesLeft }),
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: this.#client.user.id, allow: BOT_ALLOW },
        { id: ownerId, allow: MEMBER_ALLOW },
      ],
    });
  }

  #register(room) {
    this.#rooms.set(room.channelId, room);
    if (room.plan === 'time' || room.plan === 'single') {
      this.#schedule(room.channelId, room.expiresAt);
    }
    return room;
  }

  #schedule(channelId, expiresAt) {
    this.#clearTimer(channelId);
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = setTimeout(() => {
      this.#timers.delete(channelId);
      const room = this.#rooms.get(channelId);
      if (!room) {
        return;
      }
      this.#removeAndDelete(room, 'Room expired').catch((error) => {
        this.#logger.warn(`[rooms] Could not expire room: ${error.message}`);
      });
    }, Math.min(delay, 2_147_483_647));
    timer.unref?.();
    this.#timers.set(channelId, timer);
  }

  #clearTimer(channelId) {
    const timer = this.#timers.get(channelId);
    if (timer) {
      clearTimeout(timer);
      this.#timers.delete(channelId);
    }
  }

  async #updateTopic(room) {
    const channel = await this.#fetchChannel(room.channelId);
    if (!channel) {
      return;
    }
    await channel
      .setTopic(
        roomTopic({
          ownerId: room.ownerId,
          plan: room.plan,
          expiresAt: room.expiresAt,
          gamesLeft: room.gamesLeft,
        }),
      )
      .catch((error) => {
        this.#logger.warn(`[rooms] Could not update room topic: ${error.message}`);
      });
  }

  async #removeAndDelete(room, reason) {
    this.#clearTimer(room.channelId);
    this.#rooms.delete(room.channelId);
    await this.#deleteChannel(room.channelId, reason);
  }

  async #fetchChannel(channelId) {
    return (
      this.#client.channels.cache.get(channelId) ??
      (await this.#client.channels.fetch(channelId).catch(() => null))
    );
  }

  async #deleteChannel(channelId, reason) {
    const channel = await this.#fetchChannel(channelId);
    if (!channel) {
      return;
    }
    await channel.delete(reason).catch((error) => {
      this.#logger.warn(`[rooms] Could not delete room channel: ${error.message}`);
    });
  }
}
