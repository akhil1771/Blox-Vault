import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const SNOWFLAKE = /^\d{17,20}$/;

function requireEnv(env, name) {
  const value = String(env[name] ?? '').trim();
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function requireSnowflake(env, name) {
  const value = requireEnv(env, name);
  if (!SNOWFLAKE.test(value)) {
    throw new Error(`${name} must be a Discord ID (17 to 20 digits).`);
  }
  return value;
}

function optionalSnowflake(env, name) {
  const value = String(env[name] ?? '').trim();
  if (!value) {
    return null;
  }
  if (!SNOWFLAKE.test(value)) {
    throw new Error(`${name} must be a Discord ID (17 to 20 digits).`);
  }
  return value;
}

function readInt(env, name, fallback, { min, max }) {
  const raw = env[name];
  if (raw === undefined || String(raw).trim() === '') {
    return fallback;
  }
  const text = String(raw).trim();
  if (!/^-?\d+$/.test(text)) {
    throw new Error(`${name} must be a whole number.`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const missing = ['BOT_TOKEN', 'CLIENT_ID', 'GUILD_ID'].filter(
    (name) => !String(env[name] ?? '').trim(),
  );
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}.`);
  }

  const dataFile = String(env.DATA_FILE ?? '').trim() || 'data/wallets.json';

  return {
    botToken: requireEnv(env, 'BOT_TOKEN'),
    clientId: requireSnowflake(env, 'CLIENT_ID'),
    guildId: requireSnowflake(env, 'GUILD_ID'),
    databaseUrl: String(env.DATABASE_URL ?? '').trim() || null,
    dataFile: path.resolve(dataFile),
    startingBalance: readInt(env, 'STARTING_BALANCE', 1000, {
      min: 0,
      max: 1_000_000_000,
    }),
    depositCategoryId: optionalSnowflake(env, 'DEPOSIT_CATEGORY_ID'),
    roomCategoryId: optionalSnowflake(env, 'ROOM_CATEGORY_ID'),
    staffRoleId: optionalSnowflake(env, 'STAFF_ROLE_ID'),
    ticketLifetimeMs:
      readInt(env, 'TICKET_LIFETIME_MINUTES', 15, { min: 1, max: 10_080 }) * 60_000,
    port: readInt(env, 'PORT', 3000, { min: 1, max: 65_535 }),
    keepAliveUrl:
      String(env.KEEP_ALIVE_URL ?? '').trim() ||
      String(env.RENDER_EXTERNAL_URL ?? '').trim() ||
      null,
  };
}
