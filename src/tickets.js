import { ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { depositTicketPanel, ticketExpiredPanel } from './ui.js';

const TOPIC_PREFIX = 'bloxvault:ticket:';
const TOPIC_PATTERN = /^bloxvault:ticket:(\d+):(\d+)$/;
const CATEGORY_NAME = 'Deposit Tickets';

export function parseTicketTopic(topic) {
  if (typeof topic !== 'string') {
    return null;
  }
  const match = TOPIC_PATTERN.exec(topic);
  if (!match) {
    return null;
  }
  return { userId: match[1], expiresAt: Number(match[2]) };
}

function ticketName(user) {
  const cleaned = user.username
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `deposit-${cleaned || `member-${user.id}`}`.slice(0, 100);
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

export class TicketManager {
  #client;
  #logger;
  #guildId;
  #categoryId;
  #staffRoleId;
  #lifetimeMs;
  #timers = new Map();
  #queue = Promise.resolve();

  constructor({ client, config, logger = console }) {
    this.#client = client;
    this.#logger = logger;
    this.#guildId = config.guildId;
    this.#categoryId = config.depositCategoryId;
    this.#staffRoleId = config.staffRoleId;
    this.#lifetimeMs = config.ticketLifetimeMs;
  }

  async openTicket(guild, user) {
    return this.#exclusive(async () => {
      const category = await this.#resolveCategory(guild, { create: true });
      const existing = await this.#findUserTicket(category, user.id);
      if (existing) {
        return { channel: existing.channel, expiresAt: existing.expiresAt, existing: true };
      }

      const expiresAt = Date.now() + this.#lifetimeMs;
      const overwrites = await this.#buildOverwrites(guild, user.id);
      const channel = await guild.channels.create({
        name: ticketName(user),
        type: ChannelType.GuildText,
        parent: category.id,
        topic: `${TOPIC_PREFIX}${user.id}:${expiresAt}`,
        permissionOverwrites: overwrites,
      });

      try {
        await channel.send({
          components: [depositTicketPanel({ ownerId: user.id, expiresAt })],
          flags: MessageFlags.IsComponentsV2,
        });
      } catch (error) {
        await channel.delete('Could not send deposit ticket message').catch(() => {});
        throw error;
      }

      this.#schedule(channel.id, expiresAt);
      return { channel, expiresAt, existing: false };
    });
  }

  async restoreTickets() {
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
          const info = parseTicketTopic(channel.topic);
          if (!info) {
            continue;
          }
          if (info.expiresAt <= Date.now()) {
            this.#clearTimer(channel.id);
            await channel.delete('Expired deposit ticket').catch((error) => {
              this.#logger.warn(`[tickets] Could not delete expired ticket: ${error.message}`);
            });
          } else {
            this.#schedule(channel.id, info.expiresAt);
          }
        }
      } catch (error) {
        this.#logger.error(`[tickets] Could not restore tickets: ${error.message}`);
      }
    });
  }

  closeLater(channelId, delayMs = 1500) {
    this.#clearTimer(channelId);
    const timer = setTimeout(() => {
      this.#timers.delete(channelId);
      this.#deleteChannel(channelId, 'Deposit ticket closed').catch((error) => {
        this.#logger.warn(`[tickets] Could not close ticket: ${error.message}`);
      });
    }, delayMs);
    timer.unref?.();
    this.#timers.set(channelId, timer);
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
        `DEPOSIT_CATEGORY_ID (${this.#categoryId}) is not a category channel in this server.`,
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

  async #findUserTicket(category, userId) {
    for (const channel of category.children.cache.values()) {
      const info = parseTicketTopic(channel.topic);
      if (!info || info.userId !== userId) {
        continue;
      }
      if (info.expiresAt > Date.now()) {
        return { channel, expiresAt: info.expiresAt };
      }
      this.#clearTimer(channel.id);
      await channel.delete('Expired deposit ticket').catch(() => {});
    }
    return null;
  }

  async #buildOverwrites(guild, ownerId) {
    const overwrites = [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: this.#client.user.id, allow: BOT_ALLOW },
      { id: ownerId, allow: MEMBER_ALLOW },
    ];

    if (this.#staffRoleId) {
      const staffRole =
        guild.roles.cache.get(this.#staffRoleId) ??
        (await guild.roles.fetch(this.#staffRoleId).catch(() => null));
      if (staffRole) {
        overwrites.push({ id: staffRole.id, allow: MEMBER_ALLOW });
      }
    }

    return overwrites;
  }

  #schedule(channelId, expiresAt) {
    this.#clearTimer(channelId);
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = setTimeout(() => {
      this.#timers.delete(channelId);
      this.#expireTicket(channelId).catch((error) => {
        this.#logger.warn(`[tickets] Could not expire ticket: ${error.message}`);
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

  async #fetchChannel(channelId) {
    return (
      this.#client.channels.cache.get(channelId) ??
      (await this.#client.channels.fetch(channelId).catch(() => null))
    );
  }

  async #expireTicket(channelId) {
    const channel = await this.#fetchChannel(channelId);
    if (!channel) {
      return;
    }
    try {
      await channel.send({
        components: [ticketExpiredPanel()],
        flags: MessageFlags.IsComponentsV2,
      });
    } catch (error) {
      this.#logger.warn(`[tickets] Could not send expiry notice: ${error.message}`);
    }
    await channel.delete('Deposit ticket expired').catch((error) => {
      this.#logger.warn(`[tickets] Could not delete expired ticket: ${error.message}`);
    });
  }

  async #deleteChannel(channelId, reason) {
    const channel = await this.#fetchChannel(channelId);
    if (!channel) {
      return;
    }
    await channel.delete(reason);
  }
}
