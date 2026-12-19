import { MAX_REPAIR_PARTICIPANTS, type MinCostMatchingResult } from '../types';

function isValidCostMatrix(matrix: readonly (readonly number[])[]): boolean {
  const n = matrix.length;
  if (n === 0) return false;

  for (let i = 0; i < n; i += 1) {
    const row = matrix[i];
    if (row.length !== n) return false;
    for (let j = 0; j < n; j += 1) {
      const value = row[j];
      if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Solves minimum-cost perfect matching on a square bipartite cost matrix using
 * memoized bitmask dynamic programming.
 *
 * Domain-independent: knows nothing about Secret Santa, cards, IDs, AWS,
 * databases, or HTTP.
 *
 * State definition:
 *   dp(i, mask) = minimum cost to match givers i..n-1 using recipients NOT in `mask`.
 *
 * Invariant:
 *   Because each transition from giver i assigns exactly one previously unused
 *   recipient bit, the giver index `i` is always equal to popcount(mask).
 *   Therefore the memoization and choice tables can be indexed solely by `mask`
 *   (size 2^n), eliminating redundant (i, mask) storage.
 *
 * Why memoization matters:
 *   Two different partial matchings of givers 0..i-1 that consume the exact same
 *   subset of recipients leave the identical subproblem for givers i..n-1.
 *   Memoizing by `mask` ensures each subset is evaluated at most once instead
 *   of re-exploring up to i! identical permutations.
 *
 * Deterministic tie-breaking:
 *   Recipient indices are scanned from 0 to n - 1 and `best` is updated only on
 *   strict improvement (`candidate < best`), so equal-cost ties always pick the
 *   lexicographically smallest assignment vector.
 *
 * Complexity:
 *   - Time:  O(n * 2^n) — up to 2^n states, each scanning n recipients.
 *   - Space: O(2^n + n^2) — Float64Array memo + Int16Array choice (both 2^n),
 *            plus the caller's n x n cost matrix and O(n) recursion stack.
 */
export function solveMinCostMatching(
  matrix: readonly (readonly number[])[]
): MinCostMatchingResult {
  const n = matrix.length;

  // Enforce the exponential-complexity guard before any bit shifts or array allocations.
  if (n > MAX_REPAIR_PARTICIPANTS) {
    return { feasible: false, reason: 'ROOM_SIZE_EXCEEDED' };
  }

  if (!isValidCostMatrix(matrix)) {
    return { feasible: false, reason: 'INVALID_MATRIX' };
  }

  const stateCount = 1 << n;
  const fullMask = stateCount - 1;

  // Sentinel -1 means "not computed yet" (all valid costs are >= 0 or +Infinity).
  const memo = new Float64Array(stateCount);
  memo.fill(-1);

  // Stores the optimal recipient index j selected at each mask state.
  const choice = new Int16Array(stateCount);
  choice.fill(-1);

  function dp(giverIndex: number, mask: number): number {
    if (giverIndex === n) {
      return mask === fullMask ? 0 : Number.POSITIVE_INFINITY;
    }

    const cached = memo[mask];
    if (cached !== -1) {
      return cached;
    }

    let bestCost = Number.POSITIVE_INFINITY;
    let bestRecipient = -1;
    const row = matrix[giverIndex];

    for (let recipientIndex = 0; recipientIndex < n; recipientIndex += 1) {
      const bit = 1 << recipientIndex;
      if ((mask & bit) !== 0) {
        continue;
      }

      const edgeCost = row[recipientIndex];
      if (!Number.isFinite(edgeCost)) {
        continue;
      }

      const subCost = dp(giverIndex + 1, mask | bit);
      if (!Number.isFinite(subCost)) {
        continue;
      }

      const candidate = edgeCost + subCost;
      // Strict `<` retains the earliest optimal recipient index for deterministic tie-breaking.
      if (candidate < bestCost) {
        bestCost = candidate;
        bestRecipient = recipientIndex;
      }
    }

    memo[mask] = bestCost;
    choice[mask] = bestRecipient;
    return bestCost;
  }

  const minCost = dp(0, 0);
  if (!Number.isFinite(minCost)) {
    return { feasible: false, reason: 'INFEASIBLE' };
  }

  // Reconstruct the optimal assignment vector by following recorded choices.
  const assignment = new Array<number>(n);
  let mask = 0;

  for (let giverIndex = 0; giverIndex < n; giverIndex += 1) {
    const recipientIndex = choice[mask];
    if (recipientIndex < 0 || recipientIndex >= n) {
      return { feasible: false, reason: 'INFEASIBLE' };
    }

    const bit = 1 << recipientIndex;
    if ((mask & bit) !== 0) {
      return { feasible: false, reason: 'INFEASIBLE' };
    }

    assignment[giverIndex] = recipientIndex;
    mask |= bit;
  }

  if (mask !== fullMask) {
    return { feasible: false, reason: 'INFEASIBLE' };
  }

  return {
    feasible: true,
    minCost,
    assignment,
  };
}
