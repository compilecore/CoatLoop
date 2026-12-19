import { describe, expect, it } from 'vitest';
import { repairDraw } from '../algorithms/repairDraw';
import type {
  CardStatus,
  Exclusions,
  ExistingAssignment,
  Member,
  UserId,
} from '../types';

/**
 * Seeded PRNG (Mulberry32) so all optimality comparisons are 100% reproducible.
 */
function createRng(seed: number) {
  let state = seed >>> 0;
  return (maxExclusive: number): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const unit = ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    return Math.floor(unit * maxExclusive);
  };
}

/**
 * Independent test-only brute-force reference solver.
 * Enumerates ALL valid permutations of surviving recipients without reusing
 * any production DP, cost matrix, or matching logic.
 */
function bruteForceBestCost(
  survivorIds: readonly UserId[],
  exclusions: Exclusions,
  previousByGiver: ReadonlyMap<UserId, UserId>,
  enforceSealed: boolean,
  sealedGivers: ReadonlySet<UserId>
): number {
  const n = survivorIds.length;
  const used = new Array<boolean>(n).fill(false);
  let best = Number.POSITIVE_INFINITY;

  function permute(giverIndex: number, currentChanges: number): void {
    if (currentChanges >= best) {
      return;
    }

    if (giverIndex === n) {
      best = currentChanges;
      return;
    }

    const giverId = survivorIds[giverIndex];
    const previousRecipient = previousByGiver.get(giverId);
    const blocked = exclusions.get(giverId);
    const mustKeep = enforceSealed && sealedGivers.has(giverId);

    for (let recipientIndex = 0; recipientIndex < n; recipientIndex += 1) {
      if (used[recipientIndex]) continue;
      const recipientId = survivorIds[recipientIndex];
      if (recipientId === giverId) continue;
      if (blocked?.has(recipientId)) continue;
      if (mustKeep && recipientId !== previousRecipient) continue;

      const delta = recipientId === previousRecipient ? 0 : 1;
      used[recipientIndex] = true;
      permute(giverIndex + 1, currentChanges + delta);
      used[recipientIndex] = false;
    }
  }

  permute(0, 0);
  return best;
}

describe('repairDraw — independent brute-force optimality oracle', () => {
  const TOTAL_SCENARIOS = 250;

  it(`matches brute-force optimum across ${TOTAL_SCENARIOS} reproducible scenarios (up to 7 survivors)`, () => {
    const rng = createRng(20261220);
    let optimalSuccessCount = 0;
    let consentRequiredCount = 0;
    let impossibleCount = 0;

    for (let trial = 0; trial < TOTAL_SCENARIOS; trial += 1) {
      // 3..8 active pre-dropout members -> 2..7 surviving participants.
      const preDropoutCount = 3 + rng(6);
      const ids = Array.from({ length: preDropoutCount }, (_, i) => `p${i + 1}`);
      const members: Member[] = ids.map((userId) => ({ userId, status: 'ACTIVE' }));

      // Generate a random valid initial derangement by shuffling indices until no fixed points
      // (only for small test fixture generation, never in production code).
      const shuffled = ids.slice();
      let validInit = false;
      while (!validInit) {
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = rng(i + 1);
          const tmp = shuffled[i];
          shuffled[i] = shuffled[j];
          shuffled[j] = tmp;
        }
        validInit = shuffled.every((recipient, idx) => recipient !== ids[idx]);
      }

      const cardChoices: readonly CardStatus[] = ['NONE', 'DRAFT', 'SEALED'];
      const sealBias = trial % 3 === 0 ? 50 : 25;
      const assignments: ExistingAssignment[] = ids.map((giverId, idx) => {
        const statusRoll = rng(100);
        const cardStatus: CardStatus =
          statusRoll < sealBias ? 'SEALED' : cardChoices[rng(2)];
        return {
          assignmentId: `init-${trial}-${idx}`,
          giverId,
          recipientId: shuffled[idx],
          cardStatus,
        };
      });

      const initialRecipient = new Map(assignments.map((a) => [a.giverId, a.recipientId]));

      // Add directed exclusions that do NOT invalidate the initial assignment.
      const exclusions = new Map<UserId, Set<UserId>>();
      const exclusionDensity = trial % 2 === 0 ? 35 : 65;

      for (const giverId of ids) {
        const blocked = new Set<UserId>();
        for (const recipientId of ids) {
          if (recipientId === giverId) continue;
          if (recipientId === initialRecipient.get(giverId)) continue;
          if (rng(100) < exclusionDensity) {
            blocked.add(recipientId);
          }
        }
        if (blocked.size > 0) {
          exclusions.set(giverId, blocked);
        }
      }

      const droppedUserId = ids[rng(ids.length)];
      const survivorIds = ids.filter((id) => id !== droppedUserId);
      const sealedGivers = new Set(
        assignments
          .filter((a) => a.giverId !== droppedUserId && a.cardStatus === 'SEALED')
          .map((a) => a.giverId)
      );

      const protectedBest = bruteForceBestCost(
        survivorIds,
        exclusions,
        initialRecipient,
        true,
        sealedGivers
      );
      const relaxedBest = bruteForceBestCost(
        survivorIds,
        exclusions,
        initialRecipient,
        false,
        sealedGivers
      );

      let idCounter = 0;
      const result = repairDraw(
        {
          members,
          exclusions,
          assignments,
          droppedUserId,
          roomPhase: 'DRAWN',
        },
        { generateAssignmentId: () => `repaired-${trial}-${++idCounter}` }
      );

      if (Number.isFinite(protectedBest)) {
        optimalSuccessCount += 1;
        expect(result.success).toBe(true);
        if (!result.success) continue;

        expect(result.minimumCost).toBe(protectedBest);
        expect(result.changedCount).toBe(protectedBest);
        expect(result.preservedCount + result.changedCount).toBe(survivorIds.length);
        expect(result.assignments).toHaveLength(survivorIds.length);

        for (const repaired of result.assignments) {
          if (sealedGivers.has(repaired.giverId)) {
            expect(repaired.recipientId).toBe(initialRecipient.get(repaired.giverId));
          }
        }
      } else if (Number.isFinite(relaxedBest)) {
        consentRequiredCount += 1;
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.code).toBe('SEALED_CONSENT_REQUIRED');
        }
      } else {
        impossibleCount += 1;
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.code).toBe('NO_VALID_REPAIR');
        }
      }
    }

    // Confirm all three branches were thoroughly exercised across the 250 scenarios.
    expect(optimalSuccessCount).toBeGreaterThan(0);
    expect(consentRequiredCount).toBeGreaterThan(0);
    expect(impossibleCount).toBeGreaterThan(0);
  });
});
