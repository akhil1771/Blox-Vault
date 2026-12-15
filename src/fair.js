import { createHash, createHmac, randomBytes } from 'node:crypto';

export const DEFAULT_CLIENT_SEED = 'bloxvault';
export const MAX_CLIENT_SEED_LENGTH = 60;
const SERVER_SEED_BYTES = 32;
const UINT32_RANGE = 0x1_0000_0000;

export function generateServerSeed() {
  return randomBytes(SERVER_SEED_BYTES).toString('hex');
}

export function hashServerSeed(seed) {
  return createHash('sha256').update(String(seed)).digest('hex');
}

export function normalizeClientSeed(seed) {
  const text = String(seed ?? '')
    .trim()
    .slice(0, MAX_CLIENT_SEED_LENGTH);
  return text || DEFAULT_CLIENT_SEED;
}

export function createBetFairness({ wallet = null, nonce = 0 } = {}) {
  const serverSeed = generateServerSeed();
  return {
    serverSeed,
    serverSeedHash: hashServerSeed(serverSeed),
    clientSeed: normalizeClientSeed(wallet?.clientSeed),
    nonce,
  };
}

/**
 * Builds a deterministic random number generator from a bet's fairness data.
 * Each 32-byte block is HMAC-SHA256(serverSeed, `${clientSeed}:${nonce}:${cursor}`)
 * and gives eight big-endian 32-bit numbers. Integer draws use rejection sampling
 * so every value in the range has the same chance.
 */
export function createProvablyFairRng({ serverSeed, clientSeed, nonce = 0 }) {
  const key = String(serverSeed);
  const messageBase = `${normalizeClientSeed(clientSeed)}:${Number(nonce) || 0}`;
  let cursor = 0;
  let block = Buffer.alloc(0);
  let offset = 0;

  function nextUint32() {
    if (offset + 4 > block.length) {
      block = createHmac('sha256', key).update(`${messageBase}:${cursor}`).digest();
      cursor += 1;
      offset = 0;
    }
    const value = block.readUInt32BE(offset);
    offset += 4;
    return value;
  }

  function int(min, max) {
    const range = max - min;
    if (!Number.isInteger(range) || range <= 0 || range > UINT32_RANGE) {
      throw new RangeError('RNG range must be a positive integer of at most 2^32.');
    }
    const limit = Math.floor(UINT32_RANGE / range) * range;
    for (;;) {
      const value = nextUint32();
      if (value < limit) {
        return min + (value % range);
      }
    }
  }

  function float() {
    return nextUint32() / UINT32_RANGE;
  }

  return { nextUint32, int, float };
}
