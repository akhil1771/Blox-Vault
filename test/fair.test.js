import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLIENT_SEED,
  createBetFairness,
  createProvablyFairRng,
  generateServerSeed,
  hashServerSeed,
  normalizeClientSeed,
} from '../src/fair.js';
import {
  buildShoe,
  flipCoin,
  placeMines,
  rollDice,
  rollLimbo,
  rollSlots,
  startBlackjack,
} from '../src/games.js';

test('fairness seeds hash, normalize, and commit to a server seed', () => {
  const seed = generateServerSeed();
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.equal(hashServerSeed(seed), hashServerSeed(seed));
  assert.notEqual(hashServerSeed(seed), seed);

  assert.equal(normalizeClientSeed(''), DEFAULT_CLIENT_SEED);
  assert.equal(normalizeClientSeed('   '), DEFAULT_CLIENT_SEED);
  assert.equal(normalizeClientSeed('  my seed  '), 'my seed');
  assert.equal(normalizeClientSeed('x'.repeat(100)).length, 60);

  const fairness = createBetFairness({ wallet: { clientSeed: 'player-seed' }, nonce: 3 });
  assert.equal(fairness.serverSeedHash, hashServerSeed(fairness.serverSeed));
  assert.equal(fairness.clientSeed, 'player-seed');
  assert.equal(fairness.nonce, 3);
});

test('provably fair RNG is deterministic and stays inside the requested range', () => {
  const fairness = {
    serverSeed: 'a'.repeat(64),
    clientSeed: 'player-seed',
    nonce: 0,
  };
  const first = createProvablyFairRng(fairness);
  const second = createProvablyFairRng(fairness);
  const values = Array.from({ length: 20 }, () => first.int(0, 100));
  const repeat = Array.from({ length: 20 }, () => second.int(0, 100));
  assert.deepEqual(values, repeat);
  assert.ok(values.every((value) => value >= 0 && value < 100));

  const other = createProvablyFairRng({ ...fairness, clientSeed: 'other-seed' });
  const otherValues = Array.from({ length: 20 }, () => other.int(0, 100));
  assert.notDeepEqual(values, otherValues);

  assert.ok(first.float() >= 0 && first.float() < 1);
  assert.throws(() => first.int(5, 5), RangeError);
});

test('every game replays the same result from the same seeds and nonce', () => {
  const fairness = {
    serverSeed: 'b'.repeat(64),
    clientSeed: 'replay-seed',
    nonce: 0,
  };
  const replay = () => {
    const rng = createProvablyFairRng(fairness);
    return {
      coin: flipCoin(rng),
      limbo: rollLimbo(rng),
      dice: rollDice(rng),
      slots: rollSlots(rng),
      shoe: buildShoe(6, rng),
      mines: [...placeMines(3, 25, rng)],
    };
  };
  const one = replay();
  const two = replay();
  assert.deepEqual(one, two);
  assert.ok(['heads', 'tails'].includes(one.coin));
  assert.ok(one.limbo >= 1);
  assert.ok(one.dice >= 1 && one.dice <= 6);
  assert.equal(one.slots.length, 3);
  assert.equal(one.shoe.length, 312);
  assert.equal(one.mines.length, 3);

  const rng = createProvablyFairRng(fairness);
  const blackjack = startBlackjack(100, buildShoe(6, rng));
  assert.equal(blackjack.player.length, 2);
  assert.equal(blackjack.dealer.length, 2);
});
