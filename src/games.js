import { randomInt } from 'node:crypto';

export const MAX_BET = 1_000_000_000;
export const LIMBO_MIN_TARGET = 1.01;
export const LIMBO_MAX_TARGET = 100;

export const SLOT_SYMBOLS = Object.freeze([
  Object.freeze({ key: 'cherry', label: 'Cherry', weight: 40, tripleMultiplier: 3 }),
  Object.freeze({ key: 'lemon', label: 'Lemon', weight: 30, tripleMultiplier: 5 }),
  Object.freeze({ key: 'bell', label: 'Bell', weight: 18, tripleMultiplier: 10 }),
  Object.freeze({ key: 'diamond', label: 'Diamond', weight: 8, tripleMultiplier: 20 }),
  Object.freeze({ key: 'seven', label: 'Seven', weight: 4, tripleMultiplier: 50 }),
]);

const SLOT_BY_KEY = new Map(SLOT_SYMBOLS.map((symbol) => [symbol.key, symbol]));
const TOTAL_SLOT_WEIGHT = SLOT_SYMBOLS.reduce((sum, symbol) => sum + symbol.weight, 0);

// Coinflip: 50% chance, 2x total payout (bet + equal profit).
export function flipCoin() {
  return randomInt(0, 2) === 0 ? 'heads' : 'tails';
}

export function resolveCoinflip(amount, choice, result) {
  const won = choice === result;
  const payout = won ? amount * 2 : 0;
  return { result, won, payout, profit: payout - amount };
}

// Limbo: result is drawn so P(result >= target) = 1 / target.
export function rollLimbo() {
  const step = randomInt(1, 1_000_001);
  return Math.floor(100_000_000 / step) / 100;
}

export function resolveLimbo(amount, target, result) {
  const won = result >= target;
  const payout = won ? Math.floor(amount * target + 1e-9) : 0;
  return { result, target, won, payout, profit: payout - amount };
}

// Dice: guess one number from 1 to 6. An exact match pays 6x total.
export function rollDice() {
  return randomInt(1, 7);
}

export function resolveDice(amount, guess, roll) {
  const won = guess === roll;
  const payout = won ? amount * 6 : 0;
  return { result: roll, guess, won, payout, profit: payout - amount };
}

function pickSlotKey() {
  let roll = randomInt(0, TOTAL_SLOT_WEIGHT);
  for (const symbol of SLOT_SYMBOLS) {
    if (roll < symbol.weight) {
      return symbol.key;
    }
    roll -= symbol.weight;
  }
  return SLOT_SYMBOLS[0].key;
}

export function rollSlots() {
  return [pickSlotKey(), pickSlotKey(), pickSlotKey()];
}

export function slotLabel(key) {
  return SLOT_BY_KEY.get(key)?.label ?? 'Unknown';
}

export function resolveSlots(amount, reels) {
  const counts = new Map();
  for (const key of reels) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let multiplier = 0;
  let outcome = 'loss';

  if (reels.length === 3 && counts.size === 1) {
    multiplier = SLOT_BY_KEY.get(reels[0])?.tripleMultiplier ?? 0;
    outcome = 'win';
  } else if (counts.size === 2) {
    multiplier = 1;
    outcome = 'push';
  }

  const payout = amount * multiplier;
  return {
    reels: [...reels],
    multiplier,
    outcome,
    payout,
    profit: payout - amount,
    won: payout > amount,
    pushed: outcome === 'push',
  };
}
