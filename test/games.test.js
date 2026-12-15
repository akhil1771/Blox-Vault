import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MINES_GRID_SIZE,
  SLOT_SYMBOLS,
  buildShoe,
  cardLabel,
  flipCoin,
  handValue,
  hitBlackjack,
  minesMultiplier,
  placeMines,
  resolveCoinflip,
  resolveDice,
  resolveLimbo,
  resolveMinesCashout,
  resolveSlots,
  rollDice,
  rollLimbo,
  rollSlots,
  slotLabel,
  standBlackjack,
  startBlackjack,
} from '../src/games.js';

const card = (rank, suit) => ({ rank, suit });
const deckFromDrawOrder = (cards) => [...cards].reverse();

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

test('blackjack counts aces as 1 or 11 and settles natural hands correctly', () => {
  assert.equal(handValue([card('A', 'Spades'), card('K', 'Hearts')]), 21);
  assert.equal(handValue([card('A', 'Spades'), card('A', 'Hearts'), card('9', 'Clubs')]), 21);
  assert.equal(
    handValue([card('A', 'Spades'), card('A', 'Hearts'), card('A', 'Clubs'), card('9', 'Diamonds')]),
    12,
  );
  assert.equal(handValue([card('K', 'Spades'), card('Q', 'Hearts'), card('J', 'Clubs')]), 30);

  const natural = startBlackjack(
    100,
    deckFromDrawOrder([
      card('A', 'Spades'),
      card('K', 'Hearts'),
      card('10', 'Clubs'),
      card('7', 'Diamonds'),
    ]),
  );
  assert.equal(natural.phase, 'done');
  assert.equal(natural.outcome, 'win');
  assert.equal(natural.payout, 250);
  assert.equal(natural.profit, 150);
  assert.equal(natural.playerNatural, true);

  const bothNatural = startBlackjack(
    100,
    deckFromDrawOrder([
      card('A', 'Spades'),
      card('K', 'Hearts'),
      card('A', 'Clubs'),
      card('Q', 'Diamonds'),
    ]),
  );
  assert.equal(bothNatural.outcome, 'push');
  assert.equal(bothNatural.payout, 100);
  assert.equal(bothNatural.profit, 0);

  const dealerNatural = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('9', 'Hearts'),
      card('A', 'Clubs'),
      card('Q', 'Diamonds'),
    ]),
  );
  assert.equal(dealerNatural.outcome, 'loss');
  assert.equal(dealerNatural.payout, 0);
});

test('blackjack hit busts over 21 and stands automatically on 21', () => {
  const startBust = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('6', 'Hearts'),
      card('10', 'Clubs'),
      card('7', 'Diamonds'),
      card('9', 'Spades'),
    ]),
  );
  assert.equal(startBust.phase, 'player');
  const bust = hitBlackjack(startBust);
  assert.equal(bust.phase, 'done');
  assert.equal(bust.outcome, 'loss');
  assert.equal(bust.payout, 0);
  assert.equal(bust.profit, -100);
  assert.equal(handValue(bust.player), 25);

  const startTwentyOne = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('6', 'Hearts'),
      card('10', 'Clubs'),
      card('6', 'Diamonds'),
      card('5', 'Spades'),
      card('9', 'Hearts'),
    ]),
  );
  const twentyOne = hitBlackjack(startTwentyOne);
  assert.equal(twentyOne.phase, 'done');
  assert.equal(handValue(twentyOne.player), 21);
  assert.equal(handValue(twentyOne.dealer), 25);
  assert.equal(twentyOne.outcome, 'win');
  assert.equal(twentyOne.payout, 200);
  assert.equal(twentyOne.profit, 100);
});

test('blackjack stand draws for the dealer, pays wins, and returns pushes', () => {
  const startLoss = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('8', 'Hearts'),
      card('10', 'Clubs'),
      card('6', 'Diamonds'),
      card('5', 'Spades'),
    ]),
  );
  const loss = standBlackjack(startLoss);
  assert.equal(handValue(loss.dealer), 21);
  assert.equal(loss.outcome, 'loss');
  assert.equal(loss.payout, 0);

  const startPush = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('8', 'Hearts'),
      card('10', 'Clubs'),
      card('8', 'Diamonds'),
    ]),
  );
  const push = standBlackjack(startPush);
  assert.equal(push.outcome, 'push');
  assert.equal(push.payout, 100);
  assert.equal(push.profit, 0);

  const startWin = startBlackjack(
    100,
    deckFromDrawOrder([
      card('10', 'Spades'),
      card('8', 'Hearts'),
      card('10', 'Clubs'),
      card('6', 'Diamonds'),
      card('9', 'Spades'),
    ]),
  );
  const win = standBlackjack(startWin);
  assert.equal(handValue(win.dealer), 25);
  assert.equal(win.outcome, 'win');
  assert.equal(win.payout, 200);
  assert.equal(win.profit, 100);
});

test('blackjack shoe has the full set of cards', () => {
  const shoe = buildShoe(1);
  assert.equal(shoe.length, 52);
  assert.equal(new Set(shoe.map(cardLabel)).size, 52);
  assert.ok(shoe.every((item) => typeof item.rank === 'string' && typeof item.suit === 'string'));
});

test('mines places distinct mines and grows the multiplier with safe picks', () => {
  assert.equal(MINES_GRID_SIZE, 25);
  for (let run = 0; run < 25; run += 1) {
    const mines = placeMines(3);
    assert.ok(mines instanceof Set);
    assert.equal(mines.size, 3);
    for (const index of mines) {
      assert.ok(Number.isInteger(index) && index >= 0 && index < MINES_GRID_SIZE);
    }
  }
  assert.throws(() => placeMines(0), RangeError);
  assert.throws(() => placeMines(25), RangeError);
  assert.throws(() => placeMines(1.5), RangeError);

  assert.equal(minesMultiplier(3, 0), 1);
  assert.equal(minesMultiplier(3, 1), 1.1);
  assert.equal(minesMultiplier(3, 2), 1.25);
  assert.equal(minesMultiplier(3, 3), 1.44);
  assert.equal(minesMultiplier(24, 1), 24.25);
  assert.ok(minesMultiplier(3, 22) > minesMultiplier(3, 21));
  assert.throws(() => minesMultiplier(3, 23), RangeError);
  assert.throws(() => minesMultiplier(3, -1), RangeError);

  assert.deepEqual(resolveMinesCashout(100, 3, 0), {
    multiplier: 1,
    payout: 100,
    profit: 0,
    won: false,
  });
  assert.equal(resolveMinesCashout(100, 3, 2).payout, 125);
  assert.equal(resolveMinesCashout(100, 3, 2).profit, 25);
  assert.equal(resolveMinesCashout(7, 3, 1).payout, 7);
});
