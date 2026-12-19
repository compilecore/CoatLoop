import { randomUUID } from 'node:crypto';
import { buildCostMatrix } from './buildCostMatrix';
import { buildGraph, isValidMemberId } from './buildGraph';
import { createDraw } from './createDraw';
import { solveMinCostMatching } from './minCostMatching';
import { validateDraw } from './validateDraw';
import {
  MAX_REPAIR_PARTICIPANTS,
  type AssignmentPair,
  type CardStatus,
  type ExistingAssignment,
  type Member,
  type RepairError,
  type RepairInput,
  type RepairOptions,
  type RepairResult,
  type RepairSuccess,
  type RepairSummary,
  type RepairedAssignment,
  type UserId,
} from '../types';

const VALID_CARD_STATUSES = new Set<string>(['NONE', 'DRAFT', 'SEALED']);
const MAX_ID_GENERATION_ATTEMPTS = 10;

// Identity selector for Fisher-Yates so Stage 2 diagnostic checks stay deterministic.
const identityRandomInt = (maxExclusive: number): number => maxExclusive - 1;

function fail(code: RepairError['code'], message: string): RepairError {
  return { success: false, code, message };
}

function isValidCardStatus(status: unknown): status is CardStatus {
  return typeof status === 'string' && VALID_CARD_STATUSES.has(status);
}

/**
 * Validates the pre-dropout assignment snapshot independently of the DP solver.
 * Never mutates input arrays or includes userIds/pairings in error messages.
 */
function validateExistingAssignments(
  input: RepairInput
): RepairError | null {
  const seenAssignmentIds = new Set<string>();

  for (const assignment of input.assignments) {
    if (!isValidMemberId(assignment.assignmentId)) {
      return fail(
        'INVALID_EXISTING_ASSIGNMENTS',
        'Every existing assignment must have a valid non-empty assignmentId.'
      );
    }

    if (seenAssignmentIds.has(assignment.assignmentId)) {
      return fail(
        'INVALID_EXISTING_ASSIGNMENTS',
        'Existing assignment IDs must be unique.'
      );
    }
    seenAssignmentIds.add(assignment.assignmentId);

    if (!isValidCardStatus(assignment.cardStatus)) {
      return fail(
        'INVALID_EXISTING_ASSIGNMENTS',
        'Existing assignment contains an unsupported card status.'
      );
    }
  }

  // Reuse Phase 2 validator to confirm the pre-dropout matching covers every
  // active participant exactly once with no self-matches or exclusion violations.
  const validation = validateDraw(input.members, input.exclusions, input.assignments);
  if (!validation.valid) {
    const message = validation.issues[0]?.message ?? 'Existing assignments are invalid.';
    return fail('INVALID_EXISTING_ASSIGNMENTS', message);
  }

  return null;
}

/**
 * Converts a successful internal repair plan into an aggregate-only summary
 * safe to return to a host or browser without exposing individual pairings.
 */
export function toRepairSummary(result: RepairSuccess): RepairSummary {
  return {
    preservedCount: result.preservedCount,
    changedCount: result.changedCount,
    requiresConsent: false,
  };
}

/**
 * Computes a minimum-disruption dropout repair plan using memoized bitmask DP.
 *
 * The input snapshot represents room state immediately BEFORE the dropout:
 * `droppedUserId` must still be ACTIVE in `input.members`.
 *
 * Two-stage feasibility check:
 * 1. Stage 1 enforces all surviving SEALED assignments as hard locks and
 *    minimises the number of surviving givers whose recipient changes.
 * 2. If Stage 1 is infeasible, Stage 2 runs Phase 2's createDraw() as a
 *    diagnostic check with sealed locks relaxed (still respecting membership
 *    and directed exclusions). If a relaxed matching exists, returns
 *    SEALED_CONSENT_REQUIRED; otherwise returns NO_VALID_REPAIR.
 *    The relaxed matching is strictly diagnostic and is never returned,
 *    persisted, logged, or assigned IDs.
 *
 * Pure domain function: zero dependencies on AWS, React, DynamoDB, HTTP, or
 * Person 3's composer module. Never mutates inputs or logs pairings.
 */
export function repairDraw(
  input: RepairInput,
  options: RepairOptions = {}
): RepairResult {
  // 1. Only rooms in DRAWN phase can be repaired (never LOBBY or REVEALED).
  if (input.roomPhase !== 'DRAWN') {
    return fail(
      'INVALID_ROOM_PHASE',
      'Dropout repair is only permitted while the room is in the DRAWN phase.'
    );
  }

  // 2. Validate member roster structure and dropped participant state.
  const memberById = new Map<UserId, Member>();
  let preDropoutActiveCount = 0;

  for (const member of input.members) {
    if (!isValidMemberId(member.userId)) {
      return fail(
        'INVALID_EXISTING_ASSIGNMENTS',
        'Every member must have a valid non-empty userId.'
      );
    }

    if (memberById.has(member.userId)) {
      return fail(
        'INVALID_EXISTING_ASSIGNMENTS',
        'Member userIds must be unique within a room.'
      );
    }

    memberById.set(member.userId, member);
    if (member.status === 'ACTIVE') {
      preDropoutActiveCount += 1;
    }
  }

  if (!isValidMemberId(input.droppedUserId)) {
    return fail('DROPPED_MEMBER_NOT_FOUND', 'Dropped participant was not found in this room.');
  }

  const droppedMember = memberById.get(input.droppedUserId);
  if (!droppedMember) {
    return fail('DROPPED_MEMBER_NOT_FOUND', 'Dropped participant was not found in this room.');
  }

  if (droppedMember.status === 'DROPPED') {
    return fail('MEMBER_ALREADY_DROPPED', 'Participant has already dropped out of this room.');
  }

  // 3. Validate pre-dropout roster and exclusions via Phase 2 buildGraph().
  const preDropoutGraph = buildGraph(input.members, input.exclusions);
  if (!preDropoutGraph.success) {
    if (preDropoutGraph.code === 'INVALID_EXCLUSION') {
      return fail('INVALID_EXCLUSION', preDropoutGraph.message);
    }
    if (preDropoutGraph.code === 'INSUFFICIENT_MEMBERS') {
      return fail('INSUFFICIENT_MEMBERS', preDropoutGraph.message);
    }
    return fail('INVALID_EXISTING_ASSIGNMENTS', preDropoutGraph.message);
  }

  // 4. Validate the complete pre-dropout assignment snapshot.
  const assignmentError = validateExistingAssignments(input);
  if (assignmentError) {
    return assignmentError;
  }

  // 5. Enforce survivor count bounds before building exponential DP tables.
  const survivorCount = preDropoutActiveCount - 1;
  if (survivorCount < 2) {
    return fail(
      'INSUFFICIENT_MEMBERS',
      'At least two surviving active participants are required after a dropout.'
    );
  }

  if (survivorCount > MAX_REPAIR_PARTICIPANTS) {
    return fail(
      'ROOM_SIZE_EXCEEDED',
      `Dropout repair supports at most ${MAX_REPAIR_PARTICIPANTS} surviving participants.`
    );
  }

  // 6. Construct surviving roster copy (never mutating caller input) and graph.
  //    Marking droppedUserId as DROPPED lets buildGraph() cleanly ignore any
  //    exclusions involving either previously dropped or newly dropped members,
  //    while still rejecting genuinely unknown participant IDs.
  const survivingMembers: Member[] = input.members.map((member) =>
    member.userId === input.droppedUserId ? { ...member, status: 'DROPPED' } : member
  );

  const survivorGraphResult = buildGraph(survivingMembers, input.exclusions);
  if (!survivorGraphResult.success) {
    if (survivorGraphResult.code === 'INVALID_EXCLUSION') {
      return fail('INVALID_EXCLUSION', survivorGraphResult.message);
    }
    return fail('NO_VALID_REPAIR', survivorGraphResult.message);
  }

  // 7. Index existing assignments and identify protected sealed assignments.
  const existingByGiver = new Map<UserId, ExistingAssignment>();
  const existingAssignmentIds = new Set<string>();
  const previousRecipientByGiver = new Map<UserId, UserId>();
  const protectedGivers = new Set<UserId>();

  for (const assignment of input.assignments) {
    existingByGiver.set(assignment.giverId, assignment);
    existingAssignmentIds.add(assignment.assignmentId);

    // Case C: dropped giver's outgoing assignment (even if SEALED) is excluded
    // from optimisation and recorded as removed.
    if (assignment.giverId === input.droppedUserId) {
      continue;
    }

    previousRecipientByGiver.set(assignment.giverId, assignment.recipientId);

    // Case A & Case B: any surviving giver whose card is SEALED is locked.
    // If their recipient dropped out (Case B), their entire cost matrix row
    // becomes Infinity, forcing Stage 1 to report infeasibility.
    if (assignment.cardStatus === 'SEALED') {
      protectedGivers.add(assignment.giverId);
    }
  }

  // 8. Stage 1 — build cost matrix and solve minimum-disruption matching.
  const { participantIds, matrix } = buildCostMatrix(
    survivorGraphResult.graph,
    previousRecipientByGiver,
    protectedGivers
  );

  const dpResult = solveMinCostMatching(matrix);

  // 9. Stage 2 — diagnostic feasibility check if Stage 1 could not satisfy locks.
  if (!dpResult.feasible) {
    if (dpResult.reason === 'ROOM_SIZE_EXCEEDED') {
      return fail(
        'ROOM_SIZE_EXCEEDED',
        `Dropout repair supports at most ${MAX_REPAIR_PARTICIPANTS} surviving participants.`
      );
    }

    const relaxedCheck = createDraw(survivingMembers, input.exclusions, {
      randomInt: identityRandomInt,
    });

    if (relaxedCheck.success) {
      return fail(
        'SEALED_CONSENT_REQUIRED',
        'A valid repair requires changing at least one sealed assignment. Author consent is required.'
      );
    }

    return fail(
      'NO_VALID_REPAIR',
      'No valid Secret Santa matching exists for the surviving participants.'
    );
  }

  // 10. Reconstruct and independently validate the optimal surviving matching.
  const reconstructedPairs: AssignmentPair[] = participantIds.map((giverId, giverIndex) => ({
    giverId,
    recipientId: participantIds[dpResult.assignment[giverIndex]],
  }));

  const postValidation = validateDraw(survivingMembers, input.exclusions, reconstructedPairs);
  if (!postValidation.valid) {
    return fail('NO_VALID_REPAIR', 'Reconstructed repair failed invariant verification.');
  }

  let verifiedChangedCount = 0;
  for (const pair of reconstructedPairs) {
    if (pair.giverId === input.droppedUserId || pair.recipientId === input.droppedUserId) {
      return fail('NO_VALID_REPAIR', 'Reconstructed repair failed invariant verification.');
    }

    const previousRecipient = previousRecipientByGiver.get(pair.giverId);
    if (protectedGivers.has(pair.giverId) && pair.recipientId !== previousRecipient) {
      return fail('NO_VALID_REPAIR', 'Reconstructed repair violated a sealed assignment.');
    }

    if (pair.recipientId !== previousRecipient) {
      verifiedChangedCount += 1;
    }
  }

  if (verifiedChangedCount !== dpResult.minCost) {
    return fail('NO_VALID_REPAIR', 'Reconstructed repair cost did not match DP optimum.');
  }

  // 11. Assignment ID lifecycle — executed only after optimal validity is proven.
  const generateId = options.generateAssignmentId ?? randomUUID;
  const usedNewIds = new Set<string>();
  const repairedAssignments: RepairedAssignment[] = [];
  const removedAssignmentIds: string[] = [];
  const supersededAssignmentIds: string[] = [];
  const newAssignmentIds: string[] = [];

  const droppedAssignment = existingByGiver.get(input.droppedUserId);
  if (droppedAssignment) {
    removedAssignmentIds.push(droppedAssignment.assignmentId);
  }

  let preservedCount = 0;
  let changedCount = 0;

  for (const pair of reconstructedPairs) {
    const existing = existingByGiver.get(pair.giverId);
    if (!existing) {
      return fail('INVALID_EXISTING_ASSIGNMENTS', 'Missing existing assignment for a survivor.');
    }

    if (existing.recipientId === pair.recipientId) {
      // Unchanged relationship retains its exact assignmentId and cardStatus.
      repairedAssignments.push({
        assignmentId: existing.assignmentId,
        giverId: pair.giverId,
        recipientId: pair.recipientId,
        cardStatus: existing.cardStatus,
      });
      preservedCount += 1;
      continue;
    }

    // Changed relationship gets a brand-new unique assignmentId and NONE cardStatus.
    let mintedId: string | null = null;
    for (let attempt = 0; attempt < MAX_ID_GENERATION_ATTEMPTS; attempt += 1) {
      const candidate = generateId();
      if (
        isValidMemberId(candidate) &&
        !existingAssignmentIds.has(candidate) &&
        !usedNewIds.has(candidate)
      ) {
        mintedId = candidate;
        break;
      }
    }

    if (mintedId === null) {
      return fail(
        'ASSIGNMENT_ID_COLLISION',
        'Could not generate a unique assignment ID for a reassigned participant.'
      );
    }

    usedNewIds.add(mintedId);
    supersededAssignmentIds.push(existing.assignmentId);
    newAssignmentIds.push(mintedId);

    repairedAssignments.push({
      assignmentId: mintedId,
      giverId: pair.giverId,
      recipientId: pair.recipientId,
      cardStatus: 'NONE',
    });
    changedCount += 1;
  }

  return {
    success: true,
    assignments: repairedAssignments,
    preservedCount,
    changedCount,
    minimumCost: dpResult.minCost,
    removedAssignmentIds,
    supersededAssignmentIds,
    newAssignmentIds,
  };
}
