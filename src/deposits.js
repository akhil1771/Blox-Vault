import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { randomBytes } from 'node:crypto';
import { depositDeclinedPanel, depositLogPanel, depositPaymentPanel, depositRequestPanel } from './ui.js';

const REQUEST_CHANNEL_NAME = 'deposit-request';
const LOG_CHANNEL_NAME = 'deposit-logs';

function newRequestId() {
  return `dep_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
}

function newReference() {
  return `DV-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export class DepositManager {
  #client;
  #logger;
  #guildId;
  #staffRoleId;
  #store;
  #tickets;
  #requests = new Map();
  #queue = Promise.resolve();

  constructor({ client, config, logger = console, store, tickets }) {
    this.#client = client;
    this.#logger = logger;
    this.#guildId = config.guildId;
    this.#staffRoleId = config.staffRoleId ?? null;
    this.#store = store;
    this.#tickets = tickets;
  }

  #exclusive(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  get(id) {
    return this.#requests.get(id) ?? null;
  }

  async resolveRequestChannel(guild) {
    return this.#resolveChannel(guild, REQUEST_CHANNEL_NAME, true);
  }

  async resolveLogChannel(guild) {
    return this.#resolveChannel(guild, LOG_CHANNEL_NAME, true);
  }

  async #resolveAdminCategory(guild, create) {
    const existing = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && c.name === 'Blox Vault Admin',
    );
    if (existing) {
      return existing;
    }
    if (!create) {
      return null;
    }
    try {
      const fetched = await guild.channels.fetch();
      const found = fetched?.find?.(
        (c) => c.type === ChannelType.GuildCategory && c.name === 'Blox Vault Admin',
      );
      if (found) {
        return found;
      }
    } catch {
      // Fall back to creation below.
    }
    const overwrites = [
      { id: this.#client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    ];
    if (this.#staffRoleId) {
      overwrites.push({
        id: this.#staffRoleId,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      });
    }
    try {
      return await guild.channels.create({
        name: 'Blox Vault Admin',
        type: ChannelType.GuildCategory,
        permissionOverwrites: overwrites,
      });
    } catch {
      return null;
    }
  }

  async #resolveChannel(guild, name, create) {
    let channel = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildText && c.name === name,
    );
    if (!channel) {
      try {
        const fetched = await guild.channels.fetch();
        channel = fetched?.find?.(
          (c) => c.type === ChannelType.GuildText && c.name === name,
        );
      } catch {
        // Fall back to creation below.
      }
    }
    if (channel) {
      return channel;
    }
    if (!create) {
      return null;
    }

    const overwrites = [
      { id: this.#client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] },
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    ];
    if (this.#staffRoleId) {
      overwrites.push({
        id: this.#staffRoleId,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      });
    }

    const category = await this.#resolveAdminCategory(guild, true);
    channel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: category?.id ?? null,
      permissionOverwrites: overwrites,
    });
    return channel;
  }

  async #fetchChannel(id) {
    return (
      this.#client.channels.cache.get(id) ??
      (await this.#client.channels.fetch(id).catch(() => null))
    );
  }

  async #fetchMessage(channel, messageId) {
    if (!channel || !messageId) {
      return null;
    }
    return channel.messages?.fetch?.(messageId).catch(() => null) ?? null;
  }

  async #editRequestMessage(state) {
    const channel = await this.#fetchChannel(state.requestChannelId);
    if (!channel) {
      return;
    }
    const message = await this.#fetchMessage(channel, state.requestMessageId);
    const panel = depositRequestPanel({
      requestId: state.id,
      reference: state.reference,
      userId: state.userId,
      amount: state.amount,
      status: state.status,
      gamepassLink: state.gamepassLink,
      transactionId: state.transactionId,
    });
    if (message) {
      const edited = await message
        .edit({ components: [panel], flags: 32768 })
        .catch((error) => {
          this.#logger.warn(`[deposits] Could not edit request message: ${error.message}`);
          return null;
        });
      if (!edited) {
        const sent = await channel.send({ components: [panel], flags: 32768 }).catch((error) => {
          this.#logger.warn(`[deposits] Could not send request message: ${error.message}`);
          return null;
        });
        if (sent) {
          state.requestMessageId = sent.id;
        }
      }
    } else {
      const sent = await channel.send({ components: [panel], flags: 32768 }).catch((error) => {
        this.#logger.warn(`[deposits] Could not send request message: ${error.message}`);
        return null;
      });
      if (sent) {
        state.requestMessageId = sent.id;
      }
    }
  }

  async createRequest(guild, ticketChannel, user, amount) {
    return this.#exclusive(async () => {
      const requestChannel = await this.resolveRequestChannel(guild);
      const id = newRequestId();
      const state = {
        id,
        reference: newReference(),
        ticketChannelId: ticketChannel.id,
        userId: user.id,
        amount,
        status: 'pending_link',
        gamepassLink: null,
        transactionId: null,
        requestChannelId: requestChannel.id,
        requestMessageId: null,
        createdAt: Date.now(),
      };
      this.#requests.set(id, state);

      const panel = depositRequestPanel({
        requestId: id,
        reference: state.reference,
        userId: user.id,
        amount,
        status: 'pending_link',
        gamepassLink: null,
        transactionId: null,
      });
      const message = await requestChannel.send({ components: [panel], flags: 32768 }).catch(() => null);
      if (message) {
        state.requestMessageId = message.id;
      }
      return state;
    });
  }

  async sendGamepassLink(requestId, link, admin) {
    return this.#exclusive(async () => {
      const state = this.#requests.get(requestId);
      if (!state) {
        throw new Error('Deposit request not found.');
      }
      const cleanLink = String(link ?? '').trim();
      if (!cleanLink) {
        throw new Error('Gamepass link is required.');
      }
      state.gamepassLink = cleanLink;
      state.status = 'awaiting_payment';

      // Post payment panel to ticket channel.
      const ticketChannel = await this.#fetchChannel(state.ticketChannelId);
      if (ticketChannel) {
        const panel = depositPaymentPanel({
          ownerId: state.userId,
          amount: state.amount,
          gamepassLink: cleanLink,
          requestId: state.id,
          reference: state.reference,
        });
        await ticketChannel.send({ components: [panel], flags: 32768 }).catch((error) => {
          this.#logger.warn(`[deposits] Could not send payment panel: ${error.message}`);
        });
      }

      await this.#editRequestMessage(state);
      return state;
    });
  }

  async markPaid(requestId, user, transactionId = null) {
    return this.#exclusive(async () => {
      const state = this.#requests.get(requestId);
      if (!state) {
        throw new Error('Deposit request not found.');
      }
      if (state.userId !== user.id) {
        throw new Error('Not the depositor.');
      }
      if (
        state.status !== 'awaiting_payment' &&
        state.status !== 'declined'
      ) {
        return state;
      }
      state.transactionId = transactionId ? String(transactionId).trim() : null;
      state.status = 'verifying';
      await this.#editRequestMessage(state);

      // DM user
      await this.#dm(state.userId, `Your payment for ${state.amount} Robux is being verified. Please wait for admin approval.`);
      return state;
    });
  }

  async approve(requestId, admin) {
    return this.#exclusive(async () => {
      const state = this.#requests.get(requestId);
      if (!state) {
        throw new Error('Deposit request not found.');
      }
      if (state.status !== 'verifying') {
        throw new Error('This deposit is not waiting for verification.');
      }
      state.status = 'completed';

      // Credit wallet
      if (this.#store) {
        try {
          await this.#store.updateWallet(this.#guildId, state.userId, (wallet) => {
            wallet.balance += state.amount;
          });
        } catch (error) {
          this.#logger.warn(`[deposits] Could not credit wallet: ${error.message}`);
        }
      }

      await this.#editRequestMessage(state);

      // Post to log channel
      let guild = null;
      try {
        guild = this.#client.guilds.cache.get(this.#guildId) ?? (await this.#client.guilds.fetch(this.#guildId));
      } catch {
        guild = null;
      }
      const resolvedLog = guild ? await this.resolveLogChannel(guild) : null;
      if (resolvedLog) {
        const panel = depositLogPanel({
          userId: state.userId,
          amount: state.amount,
          gamepassLink: state.gamepassLink,
          adminId: admin.id,
          reference: state.reference,
          transactionId: state.transactionId,
        });
        await resolvedLog.send({ components: [panel], flags: 32768 }).catch(() => {});
      }

      // DM user success
      await this.#dm(state.userId, `Deposit successful! ${state.amount} Robux has been added to your wallet.`);

      // Close ticket
      if (this.#tickets) {
        this.#tickets.closeLater(state.ticketChannelId, 1500);
      }
      return state;
    });
  }

  async decline(requestId, admin) {
    return this.#exclusive(async () => {
      const state = this.#requests.get(requestId);
      if (!state) {
        throw new Error('Deposit request not found.');
      }
      if (state.status !== 'verifying' && state.status !== 'awaiting_payment') {
        throw new Error('This deposit is not waiting for verification.');
      }
      state.status = 'declined';
      await this.#editRequestMessage(state);

      // Post retry panel to ticket
      const ticketChannel = await this.#fetchChannel(state.ticketChannelId);
      if (ticketChannel && state.gamepassLink) {
        const panel = depositDeclinedPanel({
          ownerId: state.userId,
          amount: state.amount,
          gamepassLink: state.gamepassLink,
          requestId: state.id,
          reference: state.reference,
        });
        await ticketChannel.send({ components: [panel], flags: 32768 }).catch(() => {});
      }

      await this.#dm(state.userId, `Deposit failed. The admin could not verify your payment. Make sure you bought the gamepass, then try again.`);
      return state;
    });
  }

  async #dm(userId, text) {
    try {
      const user = await this.#client.users.fetch(userId);
      await user.send(text).catch(() => {});
    } catch {
      // Ignore DM failures.
    }
  }
}
