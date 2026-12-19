import { buildGraph } from './buildGraph';
import { defaultRandomInt, shuffle } from './shuffle';
import { validateDraw } from './validateDraw';
import type {
  AssignmentPair,
  DrawOptions,
  DrawResult,
  Exclusions,
  Member,
  UserId,
} from '../types';

/**
 * Computes a valid initial Secret Santa draw using Kuhn's bipartite matching
 * algorithm (DFS augmenting paths).
 *
 * Pure domain function: zero dependencies on AWS, React, DynamoDB, HTTP, auth,
 * or gift composer logic. Never logs pairings or returns partial assignments.
 *
 * Worst-case complexity:
 * - Graph construction: O(n^2)
 * - Matching (DFS augmenting paths): O(V * E), which is O(n^3) for a dense graph
 * - Overall space: O(n^2), dominated by the bipartite adjacency lists
 *
 * Note: Randomising giver and candidate order makes draws unpredictable, but
 * does NOT guarantee a uniform probability distribution across all valid
 * perfect matchings.
 */
export function createDraw(
  members: readonly Member[],
  exclusions: Exclusions = new Map(),
  options: DrawOptions = {}
): DrawResult {
  const graphResult = buildGraph(members, exclusions);
  if (!graphResult.success) {
    return graphResult;
  }

  const { graph } = graphResult;
  const randomInt = options.randomInt ?? defaultRandomInt;

  // Shuffle both giver processing order and every giver's candidate list
  // without mutating the graph built from caller inputs.
  const giverOrder = shuffle(graph.activeMemberIds, randomInt);
  const shuffledCandidates = new Map<UserId, readonly UserId[]>();

  for (const giverId of giverOrder) {
    const candidates = graph.adjacency.get(giverId) ?? [];
    shuffledCandidates.set(giverId, shuffle(candidates, randomInt));
  }

  // Maps recipientId -> giverId currently assigned to give to that recipient.
  const recipientOwner = new Map<UserId, UserId>();

  /**
   * Attempts to find an augmenting path starting from `giverId`.
   *
   * Why an occupied recipient may still be usable:
   * Even if `recipientId` is already matched to `currentGiver`, that giver
   * may have another valid recipient available (directly or via a chain of
   * reassignments). Relocating `currentGiver` opens `recipientId` for
   * `giverId`, repairing an earlier greedy choice and increasing the total
   * matching size by 1.
   */
  function tryMatch(giverId: UserId, visitedRecipients: Set<UserId>): boolean {
    const candidates = shuffledCandidates.get(giverId) ?? [];

    for (const recipientId of candidates) {
      if (visitedRecipients.has(recipientId)) {
        continue;
      }

      // Mark before recursing so alternating cycles terminate immediately.
      visitedRecipients.add(recipientId);

      const currentGiver = recipientOwner.get(recipientId);

      // Reassign only when the recipient is free or the existing giver can
      // successfully relocate along an augmenting path.
      if (currentGiver === undefined || tryMatch(currentGiver, visitedRecipients)) {
        recipientOwner.set(recipientId, giverId);
        return true;
      }
    }

    return false;
  }

  for (const giverId of giverOrder) {
    // Reset the visited set for each top-level DFS attempt.
    // A recipient that failed to relocate for an earlier giver might still
    // belong to a valid augmenting path starting from a different giver;
    // within a single attempt, visiting a recipient twice can never help.
    const visitedRecipients = new Set<UserId>();

    if (!tryMatch(giverId, visitedRecipients)) {
      // By Berge's theorem, failing to find an augmenting path for an
      // unmatched giver guarantees that no perfect matching exists in this
      // bipartite graph. Return no partial assignments.
      return {
        success: false,
        code: 'NO_VALID_MATCHING',
        message: 'No valid Secret Santa matching exists with the current exclusions.',
      };
    }
  }

  // Convert recipient -> giver ownership into giver -> recipient pairs
  // ordered canonically by the active roster order.
  const giverToRecipient = new Map<UserId, UserId>();
  for (const [recipientId, giverId] of recipientOwner.entries()) {
    giverToRecipient.set(giverId, recipientId);
  }

  const assignments: AssignmentPair[] = [];
  for (const giverId of graph.activeMemberIds) {
    const recipientId = giverToRecipient.get(giverId);
    if (recipientId === undefined) {
      return {
        success: false,
        code: 'NO_VALID_MATCHING',
        message: 'No valid Secret Santa matching exists with the current exclusions.',
      };
    }
    assignments.push({ giverId, recipientId });
  }

  // Defense-in-depth: independently validate the final output before returning success.
  const validation = validateDraw(members, exclusions, assignments);
  if (!validation.valid) {
    return {
      success: false,
      code: 'NO_VALID_MATCHING',
      message: 'Generated matching failed invariant verification.',
    };
  }

  return {
    success: true,
    assignments,
  };
}
