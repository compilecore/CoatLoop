import { buildGraph, isValidMemberId } from './buildGraph';
import type {
  AssignmentPair,
  Exclusions,
  Member,
  UserId,
  ValidationIssue,
  ValidationResult,
} from '../types';

/**
 * Independently verifies that a list of assignment pairs satisfies every
 * Secret Santa invariant against the original roster and directed exclusions.
 *
 * Intentionally avoids embedding userIds or pairings inside error messages
 * so private assignment information cannot leak into logs or API errors.
 */
export function validateDraw(
  members: readonly Member[],
  exclusions: Exclusions,
  assignments: readonly AssignmentPair[]
): ValidationResult {
  // Reuse graph validation to ensure the reference roster and exclusions are well-formed.
  const graphResult = buildGraph(members, exclusions);
  if (!graphResult.success) {
    return {
      valid: false,
      issues: [{ code: 'INVALID_INPUT', message: graphResult.message }],
    };
  }

  const knownIds = new Set<UserId>();
  const activeIds = new Set<UserId>();
  const droppedIds = new Set<UserId>();

  for (const member of members) {
    knownIds.add(member.userId);
    if (member.status === 'ACTIVE') {
      activeIds.add(member.userId);
    } else {
      droppedIds.add(member.userId);
    }
  }

  const issues: ValidationIssue[] = [];
  const seenGivers = new Set<UserId>();
  const seenRecipients = new Set<UserId>();

  if (assignments.length !== activeIds.size) {
    issues.push({
      code: 'COUNT_MISMATCH',
      message: `Expected ${activeIds.size} assignments, received ${assignments.length}.`,
    });
  }

  for (const pair of assignments) {
    const { giverId, recipientId } = pair;

    const giverValid = isValidMemberId(giverId) && knownIds.has(giverId);
    const recipientValid = isValidMemberId(recipientId) && knownIds.has(recipientId);

    if (!giverValid) {
      issues.push({
        code: 'UNKNOWN_GIVER',
        message: 'Assignment contains a giver outside the room roster.',
      });
    } else if (droppedIds.has(giverId)) {
      issues.push({
        code: 'DROPPED_GIVER',
        message: 'Assignment includes a dropped participant as a giver.',
      });
    } else if (seenGivers.has(giverId)) {
      issues.push({
        code: 'DUPLICATE_GIVER',
        message: 'A participant appears more than once as a giver.',
      });
    } else {
      seenGivers.add(giverId);
    }

    if (!recipientValid) {
      issues.push({
        code: 'UNKNOWN_RECIPIENT',
        message: 'Assignment contains a recipient outside the room roster.',
      });
    } else if (droppedIds.has(recipientId)) {
      issues.push({
        code: 'DROPPED_RECIPIENT',
        message: 'Assignment includes a dropped participant as a recipient.',
      });
    } else if (seenRecipients.has(recipientId)) {
      issues.push({
        code: 'DUPLICATE_RECIPIENT',
        message: 'A participant appears more than once as a recipient.',
      });
    } else {
      seenRecipients.add(recipientId);
    }

    if (giverValid && recipientValid) {
      if (giverId === recipientId) {
        issues.push({
          code: 'SELF_ASSIGNMENT',
          message: 'A participant cannot be assigned to themselves.',
        });
      }

      if (exclusions.get(giverId)?.has(recipientId)) {
        issues.push({
          code: 'EXCLUDED_ASSIGNMENT',
          message: 'An assignment violates a directed exclusion.',
        });
      }
    }
  }

  for (const activeId of activeIds) {
    if (!seenGivers.has(activeId)) {
      issues.push({
        code: 'MISSING_GIVER',
        message: 'At least one active participant is missing a gift assignment.',
      });
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  return { valid: true };
}
