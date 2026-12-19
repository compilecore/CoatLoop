import type { CostMatrixResult, MatchingGraph, UserId } from '../types';

/**
 * Locale-independent code-unit comparison so tie-breaking is identical across
 * operating systems and Node.js ICU builds.
 */
function compareUserIds(a: UserId, b: UserId): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Constructs a square cost matrix over surviving participants for
 * minimum-disruption Secret Santa repair.
 *
 * Rows represent surviving givers; columns represent surviving recipients.
 * Both axes share the same deterministically sorted `participantIds` ordering.
 *
 * Edge cost semantics:
 * - `0`        : Valid edge matching the giver's previous recipient (no disruption).
 * - `1`        : Valid edge changing the giver's recipient (disruption of 1).
 * - `Infinity` : Forbidden edge — self-assignment, directed exclusion violation,
 *                ineligible recipient, or changing a protected sealed assignment.
 *
 * If a giver is in `protectedGivers` and their previous recipient is no longer
 * a surviving valid candidate (e.g., their recipient dropped out), every entry
 * in that giver's row becomes `Infinity`. This causes Stage 1 DP optimisation
 * to report infeasibility without resorting to arbitrary large penalties.
 *
 * Does not mutate `graph`, `previousRecipientByGiver`, or `protectedGivers`.
 *
 * Time complexity: O(n^2)
 * Space complexity: O(n^2)
 */
export function buildCostMatrix(
  graph: MatchingGraph,
  previousRecipientByGiver: ReadonlyMap<UserId, UserId>,
  protectedGivers: ReadonlySet<UserId>
): CostMatrixResult {
  const participantIds = graph.activeMemberIds.slice().sort(compareUserIds);
  const n = participantIds.length;
  const matrix: number[][] = [];

  for (let i = 0; i < n; i += 1) {
    const giverId = participantIds[i];
    const allowedRecipients = new Set(graph.adjacency.get(giverId) ?? []);
    const previousRecipient = previousRecipientByGiver.get(giverId);
    const isProtected = protectedGivers.has(giverId);
    const row = new Array<number>(n);

    for (let j = 0; j < n; j += 1) {
      const recipientId = participantIds[j];

      if (giverId === recipientId || !allowedRecipients.has(recipientId)) {
        row[j] = Number.POSITIVE_INFINITY;
        continue;
      }

      if (isProtected && recipientId !== previousRecipient) {
        row[j] = Number.POSITIVE_INFINITY;
        continue;
      }

      row[j] = recipientId === previousRecipient ? 0 : 1;
    }

    matrix.push(row);
  }

  return {
    participantIds,
    matrix,
  };
}
