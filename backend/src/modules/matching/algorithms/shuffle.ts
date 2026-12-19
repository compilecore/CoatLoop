import { randomInt as cryptoRandomInt } from 'node:crypto';
import type { RandomIntFn } from '../types';

/**
 * Production default random integer generator backed by Node's CSPRNG.
 * Returns an integer in [0, maxExclusive).
 */
export function defaultRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError('maxExclusive must be a positive integer.');
  }
  return cryptoRandomInt(0, maxExclusive);
}

/**
 * Returns a new array containing the elements of `items` shuffled with an
 * unbiased Fisher-Yates (Durstenfeld) shuffle. Does not mutate the input array.
 *
 * Note: Randomising giver and candidate traversal order introduces randomness
 * into Kuhn's DFS matching, but it does NOT guarantee a uniform distribution
 * over all possible perfect matchings of a constrained graph.
 */
export function shuffle<T>(
  items: readonly T[],
  randomInt: RandomIntFn = defaultRandomInt
): T[] {
  const copy = items.slice();

  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) {
      throw new RangeError('randomInt must return an integer in [0, maxExclusive).');
    }
    const temp = copy[i];
    copy[i] = copy[j];
    copy[j] = temp;
  }

  return copy;
}
