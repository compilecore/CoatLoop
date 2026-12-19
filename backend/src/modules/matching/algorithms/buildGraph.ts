import type { BuildGraphResult, DrawError, Exclusions, Member, UserId } from '../types';

// Reject empty, whitespace-padded, or control-character identifiers.
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/**
 * Validates that a participant identifier is a non-empty, trimmed string
 * without control characters.
 */
export function isValidMemberId(value: unknown): value is UserId {
  if (typeof value !== 'string') return false;
  if (value.length === 0) return false;
  if (value.trim() !== value) return false;
  if (CONTROL_CHAR_PATTERN.test(value)) return false;
  return true;
}

function fail(code: DrawError['code'], message: string): DrawError {
  return { success: false, code, message };
}

/**
 * Validates roster and directed exclusion inputs and constructs the bipartite
 * matching graph over ACTIVE participants only.
 *
 * Handling rules:
 * - Invalid or duplicate member IDs fail immediately (across both ACTIVE and DROPPED).
 * - Fewer than 2 ACTIVE members fails with INSUFFICIENT_MEMBERS.
 * - Unknown exclusion IDs (as giver or target) fail with INVALID_EXCLUSION so
 *   stale or corrupted data is surfaced instead of silently ignored.
 * - Exclusions referencing known DROPPED members are accepted and ignored when
 *   building active edges.
 * - Redundant self-exclusions are ignored.
 * - Repeated exclusions are deduplicated naturally by Set semantics.
 * - Caller-owned `members` and `exclusions` are never mutated.
 *
 * Time complexity: O(n^2) in the worst case for building adjacency lists.
 * Space complexity: O(n^2) in the worst case for storing adjacency lists.
 */
export function buildGraph(
  members: readonly Member[],
  exclusions: Exclusions = new Map()
): BuildGraphResult {
  const knownIds = new Set<UserId>();
  const activeMemberIds: UserId[] = [];
  const activeIdSet = new Set<UserId>();

  for (const member of members) {
    if (!isValidMemberId(member.userId)) {
      return fail('INVALID_MEMBER_ID', 'Every member must have a valid non-empty userId.');
    }

    if (knownIds.has(member.userId)) {
      return fail('DUPLICATE_MEMBER_ID', 'Member userIds must be unique within a room.');
    }

    knownIds.add(member.userId);

    if (member.status === 'ACTIVE') {
      activeMemberIds.push(member.userId);
      activeIdSet.add(member.userId);
    }
  }

  if (activeMemberIds.length < 2) {
    return fail(
      'INSUFFICIENT_MEMBERS',
      'At least two active participants are required to create a draw.'
    );
  }

  // Validate every exclusion reference against the known roster before filtering to active members.
  const activeExclusions = new Map<UserId, Set<UserId>>();

  for (const [giverId, excludedSet] of exclusions.entries()) {
    if (!isValidMemberId(giverId) || !knownIds.has(giverId)) {
      return fail('INVALID_EXCLUSION', 'Exclusion references an unknown giver.');
    }

    const filteredTargets = new Set<UserId>();
    for (const targetId of excludedSet) {
      if (!isValidMemberId(targetId) || !knownIds.has(targetId)) {
        return fail('INVALID_EXCLUSION', 'Exclusion references an unknown participant.');
      }

      // Ignore redundant self-exclusions and exclusions targeting dropped members.
      if (targetId === giverId || !activeIdSet.has(targetId)) {
        continue;
      }

      filteredTargets.add(targetId);
    }

    if (activeIdSet.has(giverId)) {
      activeExclusions.set(giverId, filteredTargets);
    }
  }

  // Build adjacency lists preserving input order (shuffling is handled separately in createDraw).
  const adjacency = new Map<UserId, readonly UserId[]>();

  for (const giverId of activeMemberIds) {
    const blocked = activeExclusions.get(giverId);
    const candidates: UserId[] = [];

    for (const recipientId of activeMemberIds) {
      if (recipientId === giverId) continue;
      if (blocked?.has(recipientId)) continue;
      candidates.push(recipientId);
    }

    adjacency.set(giverId, candidates);
  }

  return {
    success: true,
    graph: {
      activeMemberIds,
      adjacency,
    },
  };
}
