import { describe, expect, it } from 'vitest';
import { getMyDrawHandler } from '../handlers/getMyDraw';
import { repairAssignmentsHandler } from '../handlers/repairAssignments';
import { saveExclusionsHandler } from '../handlers/saveExclusions';
import { startDrawHandler } from '../handlers/startDraw';
import { HOST_USER_ID, ROOM_ID, SIX_MEMBERS, createMatchingHarness } from './fixtures';

describe('Matching end-to-end local application workflow (no AWS)', () => {
  it('runs the full 16-step lifecycle from LOBBY exclusions through draw, cards, repair, and REVEALED', async () => {
    // 1. Initialize a room with six fictional participants.
    const { repo, service } = createMatchingHarness({ members: SIX_MEMBERS });

    // 2. Add directed exclusions.
    const ex1 = await saveExclusionsHandler(
      {
        auth: { userId: 'u-ananya' },
        roomId: ROOM_ID,
        body: { excludedUserIds: ['u-claire'] },
      },
      service
    );
    expect(ex1.statusCode).toBe(200);

    const ex2 = await saveExclusionsHandler(
      {
        auth: { userId: 'u-dev' },
        roomId: ROOM_ID,
        body: { excludedUserIds: ['u-elena'] },
      },
      service
    );
    expect(ex2.statusCode).toBe(200);

    // 3. Host starts the draw.
    const drawRes = await startDrawHandler(
      { auth: { userId: HOST_USER_ID }, roomId: ROOM_ID },
      service
    );
    expect(drawRes.statusCode).toBe(200);
    expect(drawRes.body).toEqual({
      success: true,
      participantCount: 6,
      phase: 'DRAWN',
    });

    // 4. Verify the DRAWN phase.
    const drawnRoom = await repo.getRoom(ROOM_ID);
    expect(drawnRoom?.phase).toBe('DRAWN');

    // 5. Each participant retrieves their personal assignment.
    const initialByGiver = new Map<string, { assignmentId: string; recipientName: string }>();
    for (const member of SIX_MEMBERS) {
      const res = await getMyDrawHandler(
        { auth: { userId: member.userId }, roomId: ROOM_ID },
        service
      );
      expect(res.statusCode).toBe(200);
      const data = res.body as {
        assignmentId: string;
        recipient: { displayName: string; wishlist: string | null };
        reassigned: boolean;
      };
      expect(data.reassigned).toBe(false);
      initialByGiver.set(member.userId, {
        assignmentId: data.assignmentId,
        recipientName: data.recipient.displayName,
      });
    }

    // 6. Verify all outgoing and incoming mappings are consistent.
    const drawnSnapshot = await repo.getMatchingSnapshot(ROOM_ID);
    expect(drawnSnapshot?.assignments).toHaveLength(6);
    for (const rec of drawnSnapshot?.assignments ?? []) {
      expect(await repo.getIncomingAssignment(ROOM_ID, rec.recipientId)).toEqual(rec);
    }

    // Pick a dropout whose incoming giver is NOT sealed so repair is feasible.
    const droppedUserId = 'u-bharat';
    const preDropIncoming = await repo.getIncomingAssignment(ROOM_ID, droppedUserId);
    expect(preDropIncoming).not.toBeNull();
    const disruptedGiverId = preDropIncoming!.giverId;

    // Pick an unaffected giver (not droppedUserId and not disruptedGiverId) for a SEALED card.
    const sealedGiver = SIX_MEMBERS.find(
      (m) => m.userId !== droppedUserId && m.userId !== disruptedGiverId
    )!;
    const sealedAssignment = await repo.getActiveAssignment(ROOM_ID, sealedGiver.userId);
    expect(sealedAssignment).not.toBeNull();

    // 7. Simulate an existing card draft for the disrupted giver.
    repo.setCard(ROOM_ID, {
      assignmentId: preDropIncoming!.assignmentId,
      status: 'DRAFT',
      version: 3,
    });

    // 8. Simulate an unaffected sealed card.
    repo.setCard(ROOM_ID, {
      assignmentId: sealedAssignment!.assignmentId,
      status: 'SEALED',
      version: 5,
    });

    // 9 & 10. Request and execute feasible participant dropout repair.
    const repairRes = await repairAssignmentsHandler(
      {
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        body: { droppedUserId, expectedVersion: drawnRoom!.version },
      },
      service
    );
    expect(repairRes.statusCode).toBe(200);

    // 11. Verify minimum disruption summary (preserved + changed = 5 survivors).
    const summary = repairRes.body as {
      success: boolean;
      preservedCount: number;
      changedCount: number;
      requiresConsent: boolean;
    };
    expect(summary.success).toBe(true);
    expect(summary.requiresConsent).toBe(false);
    expect(summary.preservedCount + summary.changedCount).toBe(5);
    expect(summary.changedCount).toBeGreaterThanOrEqual(1);

    // 12. Verify old assignment ID is no longer active when recipient changed.
    const afterDisrupted = await repo.getActiveAssignment(ROOM_ID, disruptedGiverId);
    expect(afterDisrupted).not.toBeNull();
    expect(afterDisrupted?.assignmentId).not.toBe(preDropIncoming!.assignmentId);
    expect(afterDisrupted?.reassigned).toBe(true);
    expect(afterDisrupted?.recipientId).not.toBe(droppedUserId);

    // 13. Verify unaffected sealed card metadata remains intact.
    const sealedCardAfter = repo.getCard(ROOM_ID, sealedAssignment!.assignmentId);
    expect(sealedCardAfter).toEqual({
      assignmentId: sealedAssignment!.assignmentId,
      status: 'SEALED',
      version: 5,
    });
    const oldDraftCard = repo.getCard(ROOM_ID, preDropIncoming!.assignmentId);
    expect(oldDraftCard).toEqual({
      assignmentId: preDropIncoming!.assignmentId,
      status: 'DRAFT',
      version: 3,
    });

    // 14. Verify Person 3's composer lookup returns the new active assignment.
    const composerLookup = await service.getActiveAssignment(ROOM_ID, disruptedGiverId);
    expect(composerLookup).not.toBeNull();
    expect(composerLookup?.assignmentId).toBe(afterDisrupted?.assignmentId);
    expect(composerLookup?.recipientId).toBe(afterDisrupted?.recipientId);
    expect(await service.getActiveAssignment(ROOM_ID, droppedUserId)).toBeNull();

    // 15. Transition the fixture to REVEALED.
    repo.setRoomPhase(ROOM_ID, 'REVEALED');

    // 16. Verify further repair is rejected.
    const postRevealRepair = await repairAssignmentsHandler(
      {
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        body: { droppedUserId: 'u-farhan' },
      },
      service
    );
    expect(postRevealRepair.statusCode).toBe(409);
    expect((postRevealRepair.body as { code: string }).code).toBe('INVALID_ROOM_PHASE');
  });
});
