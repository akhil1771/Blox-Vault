import { randomInt } from 'node:crypto';

const defaultRng = { int: (min, max) => randomInt(min, max) };

export const MAX_BET = 1_000_000_000;
export const LIMBO_MIN_TARGET = 1.01;
export const LIMBO_MAX_TARGET = 100;
export const LIMBO_HOUSE_EDGE = 0.95;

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
export function flipCoin(rng = defaultRng) {
  return rng.int(0, 2) === 0 ? 'heads' : 'tails';
}

export function resolveCoinflip(amount, choice, result) {
  const won = choice === result;
  const payout = won ? amount * 2 : 0;
  return { result, won, payout, profit: payout - amount };
}

// Limbo: result is drawn so P(result >= target) = 1 / target.
export function rollLimbo(rng = defaultRng) {
  const step = rng.int(1, 1_000_001);
  return Math.floor(100_000_000 / step) / 100;
}

export function resolveLimbo(amount, target, result) {
  const won = result >= target;
  const payout = won ? Math.floor(amount * target * LIMBO_HOUSE_EDGE + 1e-9) : 0;
  return { result, target, won, payout, profit: payout - amount };
}

// Dice: guess one number from 1 to 6. An exact match pays 6x total.
export function rollDice(rng = defaultRng) {
  return rng.int(1, 7);
}

export function resolveDice(amount, guess, roll) {
  const won = guess === roll;
  const payout = won ? amount * 6 : 0;
  return { result: roll, guess, won, payout, profit: payout - amount };
}

function pickSlotKey(rng = defaultRng) {
  let roll = rng.int(0, TOTAL_SLOT_WEIGHT);
  for (const symbol of SLOT_SYMBOLS) {
    if (roll < symbol.weight) {
      return symbol.key;
    }
    roll -= symbol.weight;
  }
  return SLOT_SYMBOLS[0].key;
}

export function rollSlots(rng = defaultRng) {
  return [pickSlotKey(rng), pickSlotKey(rng), pickSlotKey(rng)];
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

const CARD_RANKS = Object.freeze(['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']);
const CARD_SUITS = Object.freeze(['Spades', 'Hearts', 'Diamonds', 'Clubs']);
export const BLACKJACK_SHOE_SIZE = 6;

// Builds a shuffled multi-deck shoe. The last card is drawn first.
export function buildShoe(decks = BLACKJACK_SHOE_SIZE, rng = defaultRng) {
  const shoe = [];
  for (let deck = 0; deck < decks; deck += 1) {
    for (const suit of CARD_SUITS) {
      for (const rank of CARD_RANKS) {
        shoe.push({ rank, suit });
      }
    }
  }
  for (let index = shoe.length - 1; index > 0; index -= 1) {
    const swap = rng.int(0, index + 1);
    [shoe[index], shoe[swap]] = [shoe[swap], shoe[index]];
  }
  return shoe;
}

export function cardLabel(card) {
  return `${card.rank} of ${card.suit}`;
}

export function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === 'A') {
      aces += 1;
      total += 11;
    } else if (['J', 'Q', 'K'].includes(card.rank)) {
      total += 10;
    } else {
      total += Number(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function isBlackjackHand(cards) {
  return cards.length === 2 && handValue(cards) === 21;
}

function finishedBlackjack(state, outcome) {
  let payout = 0;
  if (outcome === 'win') {
    payout = state.playerNatural ? Math.floor(state.amount * 2.5) : state.amount * 2;
  } else if (outcome === 'push') {
    payout = state.amount;
  }
  const profit = payout - state.amount;
  return {
    ...state,
    phase: 'done',
    outcome,
    payout,
    profit,
    won: profit > 0,
    pushed: outcome === 'push',
  };
}

function settleBlackjackState(state) {
  const playerTotal = handValue(state.player);
  const dealerTotal = handValue(state.dealer);

  if (playerTotal > 21) {
    return finishedBlackjack(state, 'loss');
  }
  if (state.playerNatural && state.dealerNatural) {
    return finishedBlackjack(state, 'push');
  }
  if (state.playerNatural) {
    return finishedBlackjack(state, 'win');
  }
  if (state.dealerNatural) {
    return finishedBlackjack(state, 'loss');
  }
  if (dealerTotal > 21 || playerTotal > dealerTotal) {
    return finishedBlackjack(state, 'win');
  }
  if (playerTotal === dealerTotal) {
    return finishedBlackjack(state, 'push');
  }
  return finishedBlackjack(state, 'loss');
}

export function startBlackjack(amount, deck = buildShoe()) {
  if (!Array.isArray(deck) || deck.length < 4) {
    throw new Error('Blackjack deck needs at least 4 cards.');
  }
  const cards = [...deck];
  const draw = () => cards.pop();
  const player = [draw(), draw()];
  const dealer = [draw(), draw()];
  const state = {
    amount,
    deck: cards,
    player,
    dealer,
    phase: 'player',
    outcome: null,
    payout: 0,
    profit: -amount,
    won: false,
    pushed: false,
    playerNatural: isBlackjackHand(player),
    dealerNatural: isBlackjackHand(dealer),
  };
  if (state.playerNatural || state.dealerNatural) {
    return settleBlackjackState(state);
  }
  return state;
}

export function hitBlackjack(state) {
  if (state.phase !== 'player') {
    return state;
  }
  const deck = [...state.deck];
  const card = deck.pop();
  if (!card) {
    throw new Error('Blackjack deck is empty.');
  }
  const player = [...state.player, card];
  const next = { ...state, deck, player };
  const total = handValue(player);
  if (total > 21) {
    return settleBlackjackState(next);
  }
  if (total === 21) {
    return standBlackjack(next);
  }
  return next;
}

export function standBlackjack(state) {
  if (state.phase !== 'player') {
    return state;
  }
  const deck = [...state.deck];
  const dealer = [...state.dealer];
  while (handValue(dealer) < 17) {
    const card = deck.pop();
    if (!card) {
      throw new Error('Blackjack deck is empty.');
    }
    dealer.push(card);
  }
  return settleBlackjackState({ ...state, deck, dealer });
}

export const MINES_GRID_SIZE = 25;
export const MINES_MIN_COUNT = 1;
export const MINES_MAX_COUNT = 24;
const MINES_HOUSE_EDGE = 0.97;

export function placeMines(mineCount, totalTiles = MINES_GRID_SIZE, rng = defaultRng) {
  if (!Number.isInteger(totalTiles) || totalTiles < 2) {
    throw new RangeError('totalTiles must be an integer of at least 2.');
  }
  if (!Number.isInteger(mineCount) || mineCount < 1 || mineCount >= totalTiles) {
    throw new RangeError(`mineCount must be from 1 to ${totalTiles - 1}.`);
  }
  const tiles = Array.from({ length: totalTiles }, (_, index) => index);
  for (let index = tiles.length - 1; index > 0; index -= 1) {
    const swap = rng.int(0, index + 1);
    [tiles[index], tiles[swap]] = [tiles[swap], tiles[index]];
  }
  return new Set(tiles.slice(0, mineCount));
}

export function minesMultiplier(mineCount, safePicks, totalTiles = MINES_GRID_SIZE) {
  if (!Number.isInteger(totalTiles) || totalTiles < 2) {
    throw new RangeError('totalTiles must be an integer of at least 2.');
  }
  if (!Number.isInteger(mineCount) || mineCount < 1 || mineCount >= totalTiles) {
    throw new RangeError(`mineCount must be from 1 to ${totalTiles - 1}.`);
  }
  if (!Number.isInteger(safePicks) || safePicks < 0 || safePicks > totalTiles - mineCount) {
    throw new RangeError(`safePicks must be from 0 to ${totalTiles - mineCount}.`);
  }
  if (safePicks === 0) {
    return 1;
  }
  let survival = 1;
  for (let pick = 1; pick <= safePicks; pick += 1) {
    survival *= (totalTiles - mineCount - (pick - 1)) / (totalTiles - (pick - 1));
  }
  const fair = 1 / survival;
  return Math.floor(fair * MINES_HOUSE_EDGE * 100 + 1e-9) / 100;
}

export function resolveMinesCashout(amount, mineCount, safePicks, totalTiles = MINES_GRID_SIZE) {
  const multiplier = minesMultiplier(mineCount, safePicks, totalTiles);
  const payout = Math.floor(amount * multiplier + 1e-9);
  return { multiplier, payout, profit: payout - amount, won: payout > amount };
}
