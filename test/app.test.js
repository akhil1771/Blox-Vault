import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { loadConfig } from '../src/config.js';
import { commandData } from '../src/commands.js';
import { startHealthServer } from '../src/health.js';
import { createInteractionHandler } from '../src/interactions.js';
import { parseTicketTopic } from '../src/tickets.js';
import {
  BRAND_COLOR,
  DEPOSIT_AMOUNTS,
  baseEmbed,
  depositSelectRow,
  depositSoonEmbed,
  depositTicketEmbed,
  formatRobux,
  walletEmbed,
} from '../src/ui.js';

const silentLogger = { log() {}, warn() {}, error() {} };
const baseEnv = {
  BOT_TOKEN: 'test-token',
  CLIENT_ID: '123456789012345678',
  GUILD_ID: '876543210987654321',
};

test('config applies defaults and rejects missing or malformed values', () => {
  const config = loadConfig(baseEnv);
  assert.equal(config.startingBalance, 1000);
  assert.equal(config.port, 3000);
  assert.equal(config.ticketLifetimeMs, 900_000);
  assert.equal(config.databaseUrl, null);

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
  for (const expected of ['wallet', 'deposit', 'coinflip', 'limbo', 'dice', 'slots']) {
    assert.ok(names.includes(expected), `missing /${expected}`);
  }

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

test('embeds use the purple brand color and Robux formatting', () => {
  assert.equal(BRAND_COLOR, 0x8b5cf6);
  assert.equal(formatRobux(1000), 'R$ 1,000');
  assert.equal(baseEmbed().toJSON().color, BRAND_COLOR);

  const wallet = walletEmbed({
    balance: 1000,
    totalWagered: 200,
    totalWon: 300,
    gamesPlayed: 4,
    wins: 2,
  }).toJSON();
  assert.equal(wallet.color, BRAND_COLOR);
  assert.ok(wallet.fields.some((field) => field.value.includes('R$ 1,000')));

  const ticket = depositTicketEmbed({
    ownerId: '123456789012345678',
    expiresAt: 1_800_000_000_000,
  }).toJSON();
  assert.equal(ticket.color, BRAND_COLOR);
  assert.match(ticket.description, /<@123456789012345678>/);
  assert.match(ticket.description, /private deposit ticket/);
});

test('deposit menu is tied to the ticket owner and shows the coming-soon reply', () => {
  const ownerId = '123456789012345678';
  const row = depositSelectRow(ownerId).toJSON();
  const menu = row.components[0];
  assert.equal(menu.custom_id, `deposit_amount:${ownerId}`);
  assert.equal(menu.options.length, DEPOSIT_AMOUNTS.length);
  assert.deepEqual(
    menu.options.map((option) => option.value),
    DEPOSIT_AMOUNTS.map(String),
  );

  const soon = depositSoonEmbed(500).toJSON();
  assert.equal(soon.color, BRAND_COLOR);
  assert.match(soon.description, /coming soon/i);
  assert.match(soon.description, /R\$ 500/);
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
