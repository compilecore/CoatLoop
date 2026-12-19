import { describe, expect, it, vi } from 'vitest';
import { repairDraw, toRepairSummary } from '../algorithms/repairDraw';
import {
  MAX_REPAIR_PARTICIPANTS,
  type CardStatus,
  type Exclusions,
  type ExistingAssignment,
  type Member,
} from '../types';

function makeMembers(ids: readonly string[], droppedIds: readonly string[] = []): Member[] {
  const droppedSet = new Set(droppedIds);
  return ids.map((userId) => ({
    userId,
    status: droppedSet.has(userId) ? 'DROPPED' : 'ACTIVE',
  }));
}

function makeCycleAssignments(
  ids: readonly string[],
  statuses: Partial<Record<string, CardStatus>> = {}
): ExistingAssignment[] {
  return ids.map((giverId, idx) => ({
    assignmentId: `orig-${giverId}`,
    giverId,
    recipientId: ids[(idx + 1) % ids.length],
    cardStatus: statuses[giverId] ?? 'NONE',
  }));
}

function makeIdGenerator(prefix = 'new') {
  let counter = 0;
  return () => `${prefix}-${++counter}`;
}

function pairMap(assignments: readonly { giverId: string; recipientId: string }[]) {
  return new Map(assignments.map((a) => [a.giverId, a.recipientId]));
}

describe('repairDraw — required worked scenarios', () => {
  it('Scenario 1: simple dropout changes only the dropped member predecessor', () => {
    const members = makeMembers(['A', 'B', 'C', 'D', 'E']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D', 'E'], {
      C: 'DRAFT',
      D: 'SEALED',
    });

    const result = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator() }
    );

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.preservedCount).toBe(3);
    expect(result.changedCount).toBe(1);
    expect(result.minimumCost).toBe(1);
    expect(toRepairSummary(result)).toEqual({
      preservedCount: 3,
      changedCount: 1,
      requiresConsent: false,
    });

    const map = pairMap(result.assignments);
    expect(map.get('A')).toBe('C');
    expect(map.get('C')).toBe('D');
    expect(map.get('D')).toBe('E');
    expect(map.get('E')).toBe('A');

    expect(result.removedAssignmentIds).toEqual(['orig-B']);
    expect(result.supersededAssignmentIds).toEqual(['orig-A']);
    expect(result.newAssignmentIds).toEqual(['new-1']);

    const byGiver = new Map(result.assignments.map((a) => [a.giverId, a]));
    expect(byGiver.get('A')?.assignmentId).toBe('new-1');
    expect(byGiver.get('A')?.cardStatus).toBe('NONE');
    expect(byGiver.get('C')?.assignmentId).toBe('orig-C');
    expect(byGiver.get('C')?.cardStatus).toBe('DRAFT');
    expect(byGiver.get('D')?.assignmentId).toBe('orig-D');
    expect(byGiver.get('D')?.cardStatus).toBe('SEALED');
    expect(byGiver.get('E')?.assignmentId).toBe('orig-E');
  });

  it('Scenario 2: exclusion forces additional change while keeping sealed C -> D locked', () => {
    const members = makeMembers(['A', 'B', 'C', 'D', 'E']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D', 'E'], {
      C: 'SEALED',
    });
    const exclusions: Exclusions = new Map([['A', new Set(['C'])]]);

    const result = repairDraw(
      {
        members,
        exclusions,
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator() }
    );

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.preservedCount).toBe(2);
    expect(result.changedCount).toBe(2);
    expect(result.minimumCost).toBe(2);

    const byGiver = new Map(result.assignments.map((a) => [a.giverId, a]));
    expect(byGiver.get('C')?.recipientId).toBe('D');
    expect(byGiver.get('C')?.assignmentId).toBe('orig-C');
    expect(byGiver.get('C')?.cardStatus).toBe('SEALED');
    expect(byGiver.get('A')?.recipientId).not.toBe('C');
    expect(result.removedAssignmentIds).toEqual(['orig-B']);
    expect(result.supersededAssignmentIds).toHaveLength(2);
    expect(result.newAssignmentIds).toHaveLength(2);
  });

  it('Scenario 3: reciprocal pair dropout achieves minimumCost = 2', () => {
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments: ExistingAssignment[] = [
      { assignmentId: 'orig-A', giverId: 'A', recipientId: 'B', cardStatus: 'NONE' },
      { assignmentId: 'orig-B', giverId: 'B', recipientId: 'A', cardStatus: 'NONE' },
      { assignmentId: 'orig-C', giverId: 'C', recipientId: 'D', cardStatus: 'NONE' },
      { assignmentId: 'orig-D', giverId: 'D', recipientId: 'C', cardStatus: 'NONE' },
    ];

    const result = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator() }
    );

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.preservedCount).toBe(1);
    expect(result.changedCount).toBe(2);
    expect(result.minimumCost).toBe(2);
    expect(result.assignments).toHaveLength(3);
  });

  it('Scenario 4: dropped recipient with a sealed gift returns SEALED_CONSENT_REQUIRED', () => {
    const generateId = vi.fn(makeIdGenerator());
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D'], {
      A: 'SEALED',
      B: 'DRAFT',
      C: 'DRAFT',
      D: 'DRAFT',
    });

    const result = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: generateId }
    );

    expect(result.success).toBe(false);
    expect('assignments' in result).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('SEALED_CONSENT_REQUIRED');
    }
    expect(generateId).not.toHaveBeenCalled();
  });

  it('Scenario 5: mathematically impossible repair returns NO_VALID_REPAIR', () => {
    const generateId = vi.fn(makeIdGenerator());
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D']);
    const exclusions: Exclusions = new Map([['A', new Set(['C', 'D'])]]);

    const result = repairDraw(
      {
        members,
        exclusions,
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: generateId }
    );

    expect(result.success).toBe(false);
    expect('assignments' in result).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NO_VALID_REPAIR');
    }
    expect(generateId).not.toHaveBeenCalled();
  });

  it('Scenario 6: unaffected sealed gift blocking the only valid repair returns SEALED_CONSENT_REQUIRED', () => {
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D'], {
      C: 'SEALED',
    });
    const exclusions: Exclusions = new Map([['A', new Set(['C'])]]);

    const result = repairDraw({
      members,
      exclusions,
      assignments,
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('SEALED_CONSENT_REQUIRED');
    }
  });
});

describe('repairDraw — sealed protection, ID lifecycle, boundaries, and immutability', () => {
  it('allows dropping a giver whose own outgoing gift is SEALED (Case C)', () => {
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D'], {
      B: 'SEALED',
      C: 'SEALED',
    });

    const result = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator() }
    );

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.removedAssignmentIds).toEqual(['orig-B']);
    expect(result.preservedCount).toBe(2);
    expect(result.changedCount).toBe(1);
    const byGiver = new Map(result.assignments.map((a) => [a.giverId, a]));
    expect(byGiver.get('C')?.assignmentId).toBe('orig-C');
    expect(byGiver.get('C')?.cardStatus).toBe('SEALED');
  });

  it('handles all surviving assignments sealed when dropout is from a valid relaxed cycle', () => {
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D'], {
      A: 'SEALED',
      B: 'SEALED',
      C: 'SEALED',
      D: 'SEALED',
    });

    const result = repairDraw({
      members,
      exclusions: new Map(),
      assignments,
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('SEALED_CONSENT_REQUIRED');
    }
  });

  it('retries colliding IDs and returns ASSIGNMENT_ID_COLLISION if exhausted', () => {
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments = makeCycleAssignments(['A', 'B', 'C', 'D']);

    const candidates = ['orig-A', 'orig-B', 'unique-after-retry'];
    let idx = 0;
    const retryOk = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: () => candidates[idx++] ?? 'fallback' }
    );

    expect(retryOk.success).toBe(true);
    if (retryOk.success) {
      expect(retryOk.newAssignmentIds).toEqual(['unique-after-retry']);
    }

    const alwaysCollide = repairDraw(
      {
        members,
        exclusions: new Map(),
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: () => 'orig-C' }
    );

    expect(alwaysCollide.success).toBe(false);
    if (!alwaysCollide.success) {
      expect(alwaysCollide.code).toBe('ASSIGNMENT_ID_COLLISION');
    }
  });

  it('supports sequential dropout repairs using the previously repaired state', () => {
    const members1 = makeMembers(['A', 'B', 'C', 'D', 'E']);
    const assignments1 = makeCycleAssignments(['A', 'B', 'C', 'D', 'E']);

    const first = repairDraw(
      {
        members: members1,
        exclusions: new Map(),
        assignments: assignments1,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator('r1') }
    );
    expect(first.success).toBe(true);
    if (!first.success) return;

    const members2 = members1.map((m) =>
      m.userId === 'B' ? { ...m, status: 'DROPPED' as const } : m
    );
    const second = repairDraw(
      {
        members: members2,
        exclusions: new Map([['C', new Set(['B'])]]),
        assignments: first.assignments,
        droppedUserId: 'D',
        roomPhase: 'DRAWN',
      },
      { generateAssignmentId: makeIdGenerator('r2') }
    );
    expect(second.success).toBe(true);
    if (!second.success) return;

    expect(second.assignments).toHaveLength(3);
    expect(second.preservedCount).toBe(2);
    expect(second.changedCount).toBe(1);
    expect(second.removedAssignmentIds).toEqual(['orig-D']);
    expect(second.newAssignmentIds).toEqual(['r2-1']);
  });

  it('supports 2 survivors, 12 survivors, and rejects > 12 survivors', () => {
    // 2 survivors (from 3 active)
    const three = makeMembers(['A', 'B', 'C']);
    const res2 = repairDraw({
      members: three,
      exclusions: new Map(),
      assignments: makeCycleAssignments(['A', 'B', 'C']),
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(res2.success).toBe(true);
    if (res2.success) {
      expect(res2.assignments).toHaveLength(2);
      expect(res2.changedCount).toBe(1);
      expect(res2.preservedCount).toBe(1);
    }

    // 12 survivors (from 13 active)
    const thirteenIds = Array.from({ length: 13 }, (_, i) => `u${String(i + 1).padStart(2, '0')}`);
    const res12 = repairDraw({
      members: makeMembers(thirteenIds),
      exclusions: new Map(),
      assignments: makeCycleAssignments(thirteenIds),
      droppedUserId: 'u07',
      roomPhase: 'DRAWN',
    });
    expect(res12.success).toBe(true);
    if (res12.success) {
      expect(res12.assignments).toHaveLength(MAX_REPAIR_PARTICIPANTS);
      expect(res12.changedCount).toBe(1);
      expect(res12.preservedCount).toBe(MAX_REPAIR_PARTICIPANTS - 1);
    }

    // 13 survivors (from 14 active) -> ROOM_SIZE_EXCEEDED
    const fourteenIds = Array.from({ length: 14 }, (_, i) => `u${String(i + 1).padStart(2, '0')}`);
    const res13 = repairDraw({
      members: makeMembers(fourteenIds),
      exclusions: new Map(),
      assignments: makeCycleAssignments(fourteenIds),
      droppedUserId: 'u07',
      roomPhase: 'DRAWN',
    });
    expect(res13.success).toBe(false);
    if (!res13.success) {
      expect(res13.code).toBe('ROOM_SIZE_EXCEEDED');
    }
  });

  it('rejects invalid phases, unknown/repeated dropouts, insufficient survivors, and corrupted snapshots', () => {
    const baseMembers = makeMembers(['A', 'B', 'C', 'D']);
    const baseAssignments = makeCycleAssignments(['A', 'B', 'C', 'D']);

    const lobby = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: baseAssignments,
      droppedUserId: 'B',
      roomPhase: 'LOBBY',
    });
    expect(lobby.success).toBe(false);
    if (!lobby.success) expect(lobby.code).toBe('INVALID_ROOM_PHASE');

    const revealed = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: baseAssignments,
      droppedUserId: 'B',
      roomPhase: 'REVEALED',
    });
    expect(revealed.success).toBe(false);
    if (!revealed.success) expect(revealed.code).toBe('INVALID_ROOM_PHASE');

    const unknownDrop = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: baseAssignments,
      droppedUserId: 'Z',
      roomPhase: 'DRAWN',
    });
    expect(unknownDrop.success).toBe(false);
    if (!unknownDrop.success) expect(unknownDrop.code).toBe('DROPPED_MEMBER_NOT_FOUND');

    const alreadyDropped = repairDraw({
      members: makeMembers(['A', 'B', 'C', 'D'], ['D']),
      exclusions: new Map(),
      assignments: makeCycleAssignments(['A', 'B', 'C']),
      droppedUserId: 'D',
      roomPhase: 'DRAWN',
    });
    expect(alreadyDropped.success).toBe(false);
    if (!alreadyDropped.success) expect(alreadyDropped.code).toBe('MEMBER_ALREADY_DROPPED');

    const tooFew = repairDraw({
      members: makeMembers(['A', 'B']),
      exclusions: new Map(),
      assignments: makeCycleAssignments(['A', 'B']),
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(tooFew.success).toBe(false);
    if (!tooFew.success) expect(tooFew.code).toBe('INSUFFICIENT_MEMBERS');

    const duplicateAssignmentId = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: baseAssignments.map((a) => ({ ...a, assignmentId: 'same-id' })),
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(duplicateAssignmentId.success).toBe(false);
    if (!duplicateAssignmentId.success) {
      expect(duplicateAssignmentId.code).toBe('INVALID_EXISTING_ASSIGNMENTS');
    }

    const missingAssignment = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: baseAssignments.slice(0, 3),
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(missingAssignment.success).toBe(false);
    if (!missingAssignment.success) {
      expect(missingAssignment.code).toBe('INVALID_EXISTING_ASSIGNMENTS');
    }

    const selfAssignment = repairDraw({
      members: baseMembers,
      exclusions: new Map(),
      assignments: [
        { assignmentId: 'a1', giverId: 'A', recipientId: 'A', cardStatus: 'NONE' },
        { assignmentId: 'a2', giverId: 'B', recipientId: 'C', cardStatus: 'NONE' },
        { assignmentId: 'a3', giverId: 'C', recipientId: 'D', cardStatus: 'NONE' },
        { assignmentId: 'a4', giverId: 'D', recipientId: 'B', cardStatus: 'NONE' },
      ],
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(selfAssignment.success).toBe(false);
    if (!selfAssignment.success) {
      expect(selfAssignment.code).toBe('INVALID_EXISTING_ASSIGNMENTS');
    }

    const badExclusion = repairDraw({
      members: baseMembers,
      exclusions: new Map([['A', new Set(['GHOST'])]]),
      assignments: baseAssignments,
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });
    expect(badExclusion.success).toBe(false);
    if (!badExclusion.success) {
      expect(badExclusion.code).toBe('INVALID_EXCLUSION');
    }
  });

  it('never mutates inputs and never logs any pairing data', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const members = makeMembers(['A', 'B', 'C', 'D', 'E']);
      const exclusions = new Map([['A', new Set(['C'])]]);
      const assignments = makeCycleAssignments(['A', 'B', 'C', 'D', 'E'], {
        C: 'SEALED',
        D: 'DRAFT',
      });

      const membersSnap = members.map((m) => ({ ...m }));
      const assignmentsSnap = assignments.map((a) => ({ ...a }));
      const exSnap = Array.from(exclusions.entries()).map(([k, v]) => [k, Array.from(v)]);

      const result = repairDraw({
        members,
        exclusions,
        assignments,
        droppedUserId: 'B',
        roomPhase: 'DRAWN',
      });
      expect(result.success).toBe(true);

      expect(members).toEqual(membersSnap);
      expect(assignments).toEqual(assignmentsSnap);
      expect(
        Array.from(exclusions.entries()).map(([k, v]) => [k, Array.from(v)])
      ).toEqual(exSnap);
      expect(logSpy).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('returns NO_VALID_REPAIR when every surviving giver has a candidate but no perfect matching exists', () => {
    // Valid initial matching: A->B, B->D, C->A, D->C (respects A excluding D and D excluding A).
    // When B drops out, surviving edges are A->[C], D->[C], C->[A, D]:
    // every surviving giver has >= 1 candidate, yet A and D both compete for C.
    const members = makeMembers(['A', 'B', 'C', 'D']);
    const assignments: ExistingAssignment[] = [
      { assignmentId: 'orig-A', giverId: 'A', recipientId: 'B', cardStatus: 'NONE' },
      { assignmentId: 'orig-B', giverId: 'B', recipientId: 'D', cardStatus: 'NONE' },
      { assignmentId: 'orig-C', giverId: 'C', recipientId: 'A', cardStatus: 'NONE' },
      { assignmentId: 'orig-D', giverId: 'D', recipientId: 'C', cardStatus: 'NONE' },
    ];
    const exclusions: Exclusions = new Map([
      ['A', new Set(['D'])],
      ['D', new Set(['A'])],
    ]);

    const result = repairDraw({
      members,
      exclusions,
      assignments,
      droppedUserId: 'B',
      roomPhase: 'DRAWN',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NO_VALID_REPAIR');
    }
  });
});
