import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WalletStore } from '../src/store.js';

const silentLogger = { log() {}, warn() {}, error() {} };

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'blox-vault-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('JSON wallet store starts with the starting balance and persists updates', async (t) => {
  const dataFile = path.join(await tempDir(t), 'wallets.json');
  const store = new WalletStore({ dataFile, startingBalance: 1000, logger: silentLogger });
  await store.init();

  const initial = await store.getWallet('guild-1', 'user-1');
  assert.deepEqual(initial, {
    balance: 1000,
    totalWagered: 0,
    totalWon: 0,
    netProfit: 0,
    gamesPlayed: 0,
    wins: 0,
    clientSeed: '',
  });

  const { wallet } = await store.updateWallet('guild-1', 'user-1', (wallet) => {
    wallet.balance -= 250;
    wallet.totalWagered += 250;
    wallet.netProfit = -150;
    return 'done';
  });
  assert.equal(wallet.balance, 750);
  assert.equal(wallet.netProfit, -150);
  await store.close();

  const reloaded = new WalletStore({ dataFile, startingBalance: 1000, logger: silentLogger });
  await reloaded.init();
  const persisted = await reloaded.getWallet('guild-1', 'user-1');
  assert.equal(persisted.balance, 750);
  assert.equal(persisted.totalWagered, 250);
  assert.equal(persisted.netProfit, -150);
  await reloaded.close();
});

test('JSON wallet store serializes concurrent updates for the same user', async (t) => {
  const dataFile = path.join(await tempDir(t), 'wallets.json');
  const store = new WalletStore({ dataFile, startingBalance: 1000, logger: silentLogger });
  await store.init();

  await Promise.all(
    Array.from({ length: 20 }, () =>
      store.updateWallet('guild-1', 'user-1', async (wallet) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        wallet.balance -= 10;
      }),
    ),
  );

  const wallet = await store.getWallet('guild-1', 'user-1');
  assert.equal(wallet.balance, 800);
  await store.close();
});

test('wallet store rejects invalid values and does not save them', async (t) => {
  const dataFile = path.join(await tempDir(t), 'wallets.json');
  const store = new WalletStore({ dataFile, startingBalance: 100, logger: silentLogger });
  await store.init();

  await assert.rejects(
    store.updateWallet('guild-1', 'user-1', (wallet) => {
      wallet.balance = -1;
    }),
    /Invalid wallet value/,
  );

  const wallet = await store.getWallet('guild-1', 'user-1');
  assert.equal(wallet.balance, 100);
  await store.close();
});
