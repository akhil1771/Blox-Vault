import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS wallets (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  balance BIGINT NOT NULL DEFAULT 0,
  total_wagered BIGINT NOT NULL DEFAULT 0,
  total_won BIGINT NOT NULL DEFAULT 0,
  net_profit BIGINT NOT NULL DEFAULT 0,
  games_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  client_seed TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
)`;

const MIGRATE_SQL = `
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS net_profit BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS client_seed TEXT NOT NULL DEFAULT ''`;

const UPSERT_SQL = `
INSERT INTO wallets (
  guild_id, user_id, balance, total_wagered, total_won, net_profit, games_played, wins,
  client_seed, updated_at
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
ON CONFLICT (guild_id, user_id) DO UPDATE SET
  balance = EXCLUDED.balance,
  total_wagered = EXCLUDED.total_wagered,
  total_won = EXCLUDED.total_won,
  net_profit = EXCLUDED.net_profit,
  games_played = EXCLUDED.games_played,
  wins = EXCLUDED.wins,
  client_seed = EXCLUDED.client_seed,
  updated_at = NOW()`;

const WALLET_FIELDS = ['balance', 'totalWagered', 'totalWon', 'gamesPlayed', 'wins'];

function blankWallet(startingBalance) {
  return {
    balance: startingBalance,
    totalWagered: 0,
    totalWon: 0,
    netProfit: 0,
    gamesPlayed: 0,
    wins: 0,
    clientSeed: '',
  };
}

function toSslConfig(connectionString) {
  try {
    const url = new URL(connectionString);
    if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
      return false;
    }
    if (url.searchParams.get('sslmode') === 'disable') {
      return false;
    }
  } catch {
    // Let pg report a malformed connection string.
  }
  return { rejectUnauthorized: false };
}

export class WalletStore {
  #config;
  #pool = null;
  #json = null;
  #queue = Promise.resolve();
  #ready = false;

  constructor({ databaseUrl = null, dataFile, startingBalance = 0, logger = console }) {
    this.#config = { databaseUrl, dataFile, startingBalance, logger };
  }

  get usesDatabase() {
    return Boolean(this.#pool);
  }

  async init() {
    if (this.#ready) {
      return;
    }

    const { databaseUrl, dataFile, logger } = this.#config;

    if (databaseUrl) {
      this.#pool = new Pool({
        connectionString: databaseUrl,
        ssl: toSslConfig(databaseUrl),
        max: 5,
        connectionTimeoutMillis: 10_000,
      });
      this.#pool.on('error', (error) => {
        logger.error(`[db] PostgreSQL client error: ${error.message}`);
      });
      await this.#pool.query(CREATE_TABLE_SQL);
      await this.#pool.query(MIGRATE_SQL);
      logger.log('[db] Connected to PostgreSQL.');
    } else {
      const dir = path.dirname(dataFile);
      await mkdir(dir, { recursive: true });
      try {
        const raw = await readFile(dataFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('the file must contain a JSON object');
        }
        this.#json = parsed;
      } catch (error) {
        if (error.code === 'ENOENT') {
          this.#json = {};
        } else {
          throw new Error(`Could not read data file ${dataFile}: ${error.message}`);
        }
      }
      logger.log(`[db] Using JSON wallet file ${dataFile}.`);
    }

    this.#ready = true;
  }

  async close() {
    await this.#queue.catch(() => {});
    if (this.#pool) {
      await this.#pool.end();
      this.#pool = null;
    }
    this.#json = null;
    this.#ready = false;
  }

  async getWallet(guildId, userId) {
    this.#assertReady();
    return this.#exclusive(async () => ({ ...(await this.#load(guildId, userId)) }));
  }

  /**
   * Loads a wallet, runs `mutator(wallet)`, validates and saves it.
   * The whole operation is serialized so two games cannot spend the same balance.
   */
  async updateWallet(guildId, userId, mutator) {
    this.#assertReady();
    return this.#exclusive(async () => {
      const wallet = await this.#load(guildId, userId);
      const result = await mutator(wallet);
      this.#validate(wallet);
      await this.#save(guildId, userId, wallet);
      return { wallet: { ...wallet }, result };
    });
  }

  #assertReady() {
    if (!this.#ready) {
      throw new Error('WalletStore.init() must be called before use.');
    }
  }

  #exclusive(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  #key(guildId, userId) {
    return `${guildId}:${userId}`;
  }

  #validate(wallet) {
    for (const field of WALLET_FIELDS) {
      const value = wallet[field];
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Invalid wallet value for ${field}.`);
      }
    }
    if (!Number.isSafeInteger(wallet.netProfit)) {
      throw new Error('Invalid wallet value for netProfit.');
    }
    if (typeof wallet.clientSeed !== 'string' || wallet.clientSeed.length > 60) {
      throw new Error('Invalid wallet value for clientSeed.');
    }
  }

  async #load(guildId, userId) {
    if (this.#pool) {
      const { rows } = await this.#pool.query(
        `SELECT balance, total_wagered, total_won, net_profit, games_played, wins, client_seed
         FROM wallets WHERE guild_id = $1 AND user_id = $2`,
        [guildId, userId],
      );
      if (rows.length === 0) {
        return blankWallet(this.#config.startingBalance);
      }
      const row = rows[0];
      return {
        balance: Number(row.balance),
        totalWagered: Number(row.total_wagered),
        totalWon: Number(row.total_won),
        netProfit: Number(row.net_profit),
        gamesPlayed: Number(row.games_played),
        wins: Number(row.wins),
        clientSeed: typeof row.client_seed === 'string' ? row.client_seed : '',
      };
    }

    const stored = this.#json[this.#key(guildId, userId)];
    if (!stored) {
      return blankWallet(this.#config.startingBalance);
    }
    const wallet = { ...blankWallet(0), ...stored };
    this.#validate(wallet);
    return wallet;
  }

  async #save(guildId, userId, wallet) {
    if (this.#pool) {
      await this.#pool.query(UPSERT_SQL, [
        guildId,
        userId,
        String(wallet.balance),
        String(wallet.totalWagered),
        String(wallet.totalWon),
        String(wallet.netProfit),
        wallet.gamesPlayed,
        wallet.wins,
        wallet.clientSeed ?? '',
      ]);
      return;
    }

    this.#json[this.#key(guildId, userId)] = { ...wallet };
    const tempFile = `${this.#config.dataFile}.${process.pid}.tmp`;
    await writeFile(tempFile, JSON.stringify(this.#json, null, 2), 'utf8');
    await rename(tempFile, this.#config.dataFile);
  }
}
