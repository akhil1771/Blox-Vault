import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SLOT_SYMBOLS,
  flipCoin,
  resolveCoinflip,
  resolveDice,
  resolveLimbo,
  resolveSlots,
  rollDice,
  rollLimbo,
  rollSlots,
  slotLabel,
} from '../src/games.js';

test('coinflip pays 2x on a correct call and nothing on a miss', () => {
  assert.deepEqual(resolveCoinflip(100, 'heads', 'heads'), {
    result: 'heads',
    won: true,
    payout: 200,
    profit: 100,
  });
  assert.deepEqual(resolveCoinflip(100, 'heads', 'tails'), {
    result: 'tails',
    won: false,
    payout: 0,
    profit: -100,
  });
});

test('limbo pays stake times target only when the roll reaches the target', () => {
  assert.equal(resolveLimbo(100, 2, 2).payout, 200);
  assert.equal(resolveLimbo(100, 2, 1.99).payout, 0);
  assert.equal(resolveLimbo(100, 1.5, 1.6).payout, 150);
  assert.equal(resolveLimbo(7, 2.5, 10).payout, 17);
  assert.equal(resolveLimbo(100, 100, 99.99).payout, 0);
});

test('dice pays 6x only for an exact guess', () => {
  assert.equal(resolveDice(50, 4, 4).payout, 300);
  assert.equal(resolveDice(50, 4, 3).payout, 0);
});

test('slots pay three of a kind, return the stake on two matching, and lose otherwise', () => {
  const jackpot = resolveSlots(100, ['seven', 'seven', 'seven']);
  assert.equal(jackpot.multiplier, 50);
  assert.equal(jackpot.payout, 5000);
  assert.equal(jackpot.won, true);

  const cherries = resolveSlots(100, ['cherry', 'cherry', 'cherry']);
  assert.equal(cherries.multiplier, 3);
  assert.equal(cherries.payout, 300);

  const push = resolveSlots(100, ['cherry', 'lemon', 'cherry']);
  assert.equal(push.outcome, 'push');
  assert.equal(push.payout, 100);
  assert.equal(push.won, false);

  const loss = resolveSlots(100, ['cherry', 'lemon', 'bell']);
  assert.equal(loss.outcome, 'loss');
  assert.equal(loss.payout, 0);
});

test('random rolls stay inside their valid ranges', () => {
  const validKeys = new Set(SLOT_SYMBOLS.map((symbol) => symbol.key));
  for (let i = 0; i < 250; i += 1) {
    assert.ok(['heads', 'tails'].includes(flipCoin()));

    const limbo = rollLimbo();
    assert.ok(Number.isFinite(limbo) && limbo >= 1);

    const dice = rollDice();
    assert.ok(Number.isInteger(dice) && dice >= 1 && dice <= 6);

    const reels = rollSlots();
    assert.equal(reels.length, 3);
    assert.ok(reels.every((key) => validKeys.has(key)));
  }
  assert.equal(slotLabel('seven'), 'Seven');
  assert.equal(slotLabel('unknown'), 'Unknown');
});
