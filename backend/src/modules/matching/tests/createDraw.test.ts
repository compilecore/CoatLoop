import { describe, expect, it, vi } from 'vitest';
import { createDraw } from '../algorithms/createDraw';
import { shuffle } from '../algorithms/shuffle';
import { validateDraw } from '../algorithms/validateDraw';
import type { Exclusions, Member, RandomIntFn, UserId } from '../types';

function makeActiveMembers(ids: readonly string[]): Member[] {
  return ids.map((userId) => ({ userId, status: 'ACTIVE' }));
}

function makeRangeMembers(count: number): Member[] {
  return Array.from({ length: count }, (_, idx) => ({
    userId: `u${idx + 1}`,
    status: 'ACTIVE' as const,
  }));
}

/**
 * Identity randomInt for Fisher-Yates: returning `maxExclusive - 1` makes
 * every element swap with itself, leaving traversal order completely unchanged.
 */
const identityRandomInt: RandomIntFn = (maxExclusive) => maxExclusive - 1;

/**
 * Simple deterministic PRNG (Mulberry32) for reproducible property tests.
 */
function createSeededRandomInt(seed: number): RandomIntFn {
  let state = seed >>> 0;
  return (maxExclusive: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const unit = ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    return Math.floor(unit * maxExclusive);
  };
}

/**
 * Naive greedy matcher used ONLY to prove the greedy failure case actually fails
 * without augmenting paths under the same traversal order.
 */
function naiveGreedyMatch(
  activeIds: readonly UserId[],
  exclusions: Exclusions
): boolean {
  const usedRecipients = new Set<UserId>();

  for (const giverId of activeIds) {
    const blocked = exclusions.get(giverId);
    const choice = activeIds.find(
      (recipientId) =>
        recipientId !== giverId &&
        !blocked?.has(recipientId) &&
        !usedRecipients.has(recipientId)
    );
    if (!choice) return false;
    usedRecipients.add(choice);
  }

  return true;
}

/**
 * Test-only brute-force reference solver to independently verify whether a
 * valid perfect matching exists for small graphs (n <= 7).
 */
function bruteForceHasPerfectMatching(
  members: readonly Member[],
  exclusions: Exclusions
): boolean {
  const activeIds = members.filter((m) => m.status === 'ACTIVE').map((m) => m.userId);
  if (activeIds.length < 2) return false;

  const used = new Set<UserId>();

  function backtrack(index: number): boolean {
    if (index === activeIds.length) {
      return true;
    }

    const giverId = activeIds[index];
    const blocked = exclusions.get(giverId);

    for (const recipientId of activeIds) {
      if (recipientId === giverId) continue;
      if (blocked?.has(recipientId)) continue;
      if (used.has(recipientId)) continue;

      used.add(recipientId);
      if (backtrack(index + 1)) {
        return true;
      }
      used.delete(recipientId);
    }

    return false;
  }

  return backtrack(0);
}

describe('createDraw — basic matching', () => {
  it('matches two active participants reciprocally', () => {
    const members = makeActiveMembers(['A', 'B']);
    const result = createDraw(members, new Map());

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(validateDraw(members, new Map(), result.assignments)).toEqual({ valid: true });
    expect(result.assignments).toEqual([
      { giverId: 'A', recipientId: 'B' },
      { giverId: 'B', recipientId: 'A' },
    ]);
  });

  it('matches three and four active participants without exclusions', () => {
    for (const count of [3, 4]) {
      const members = makeRangeMembers(count);
      const result = createDraw(members, new Map());

      expect(result.success).toBe(true);
      if (!result.success) continue;

      expect(result.assignments).toHaveLength(count);
      expect(validateDraw(members, new Map(), result.assignments)).toEqual({ valid: true });
    }
  });

  it('matches six active participants with directed exclusions', () => {
    const members = makeRangeMembers(6);
    const exclusions: Exclusions = new Map([
      ['u1', new Set(['u2', 'u3'])],
      ['u2', new Set(['u4'])],
      ['u3', new Set(['u1'])],
      ['u5', new Set(['u6'])],
    ]);

    const result = createDraw(members, exclusions, {
      randomInt: createSeededRandomInt(42),
    });

    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(validateDraw(members, exclusions, result.assignments)).toEqual({ valid: true });
  });

  it('matches twelve active participants and larger groups (> 12) without any DP limit', () => {
    for (const count of [12, 25]) {
      const members = makeRangeMembers(count);
      const exclusions: Exclusions = new Map(
        members.map((m, idx) => [
          m.userId,
          new Set([members[(idx + 1) % count].userId]),
        ])
      );

      const result = createDraw(members, exclusions, {
        randomInt: createSeededRandomInt(100 + count),
      });

      expect(result.success).toBe(true);
      if (!result.success) continue;

      expect(result.assignments).toHaveLength(count);
      expect(validateDraw(members, exclusions, result.assignments)).toEqual({ valid: true });
    }
  });

  it('excludes dropped members from generated assignments', () => {
    const members: Member[] = [
      { userId: 'u1', status: 'ACTIVE' },
      { userId: 'u2', status: 'ACTIVE' },
      { userId: 'u3', status: 'ACTIVE' },
      { userId: 'u4', status: 'DROPPED' },
    ];
    const exclusions: Exclusions = new Map([['u1', new Set(['u4'])]]);

    const result = createDraw(members, exclusions);
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.assignments).toHaveLength(3);
    expect(validateDraw(members, exclusions, result.assignments)).toEqual({ valid: true });
    expect(result.assignments.some((p) => p.giverId === 'u4' || p.recipientId === 'u4')).toBe(
      false
    );
  });
});

describe('createDraw — invalid input propagation', () => {
  it('fails without partial assignments for invalid rosters and exclusions', () => {
    const cases: Array<{ members: Member[]; exclusions: Exclusions; code: string }> = [
      { members: [], exclusions: new Map(), code: 'INSUFFICIENT_MEMBERS' },
      { members: makeActiveMembers(['A']), exclusions: new Map(), code: 'INSUFFICIENT_MEMBERS' },
      {
        members: makeActiveMembers(['A', 'A', 'B']),
        exclusions: new Map(),
        code: 'DUPLICATE_MEMBER_ID',
      },
      {
        members: makeActiveMembers(['', 'B']),
        exclusions: new Map(),
        code: 'INVALID_MEMBER_ID',
      },
      {
        members: makeActiveMembers(['A', 'B']),
        exclusions: new Map([['A', new Set(['GHOST'])]]),
        code: 'INVALID_EXCLUSION',
      },
    ];

    for (const testCase of cases) {
      const result = createDraw(testCase.members, testCase.exclusions);
      expect(result.success).toBe(false);
      expect('assignments' in result).toBe(false);
      if (!result.success) {
        expect(result.code).toBe(testCase.code);
      }
    }
  });
});

describe('createDraw — impossible configurations', () => {
  it('fails when one giver excludes every eligible recipient', () => {
    const members = makeActiveMembers(['A', 'B', 'C']);
    const exclusions: Exclusions = new Map([['A', new Set(['B', 'C'])]]);

    const result = createDraw(members, exclusions);
    expect(result.success).toBe(false);
    expect('assignments' in result).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NO_VALID_MATCHING');
    }
  });

  it('fails when multiple givers compete for a single valid recipient', () => {
    // A -> [C], B -> [C], C -> [A, B]: every giver has >= 1 candidate, yet no perfect matching exists.
    const members = makeActiveMembers(['A', 'B', 'C']);
    const exclusions: Exclusions = new Map([
      ['A', new Set(['B'])],
      ['B', new Set(['A'])],
    ]);

    const result = createDraw(members, exclusions);
    expect(result.success).toBe(false);
    expect('assignments' in result).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NO_VALID_MATCHING');
    }
  });
});

describe('createDraw — greedy failure repaired by augmenting path', () => {
  it('recovers from a greedy trap on A->[B,C], B->[A,C], C->[B]', () => {
    const members = makeActiveMembers(['A', 'B', 'C']);
    const exclusions: Exclusions = new Map([['C', new Set(['A'])]]);

    // Confirm a naive greedy pass with the exact same order fails.
    expect(naiveGreedyMatch(['A', 'B', 'C'], exclusions)).toBe(false);

    // Identity randomInt preserves giver order [A, B, C] and candidate lists:
    // A -> [B, C], B -> [A, C], C -> [B].
    const result = createDraw(members, exclusions, { randomInt: identityRandomInt });
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.assignments).toEqual([
      { giverId: 'A', recipientId: 'C' },
      { giverId: 'B', recipientId: 'A' },
      { giverId: 'C', recipientId: 'B' },
    ]);
    expect(validateDraw(members, exclusions, result.assignments)).toEqual({ valid: true });
  });
});

describe('createDraw — privacy, determinism, and immutability', () => {
  it('produces deterministic output for identical random sources and never mutates inputs', () => {
    const members = makeRangeMembers(8);
    const exclusions: Exclusions = new Map([
      ['u1', new Set(['u2'])],
      ['u4', new Set(['u5', 'u6'])],
    ]);
    const membersBefore = members.map((m) => ({ ...m }));
    const exBefore = Array.from(exclusions.entries()).map(([k, v]) => [k, Array.from(v)]);

    const first = createDraw(members, exclusions, { randomInt: createSeededRandomInt(999) });
    const second = createDraw(members, exclusions, { randomInt: createSeededRandomInt(999) });

    expect(first).toEqual(second);
    expect(members).toEqual(membersBefore);
    expect(
      Array.from(exclusions.entries()).map(([k, v]) => [k, Array.from(v)])
    ).toEqual(exBefore);
  });

  it('shuffle never mutates input and rejects out-of-range randomInt values', () => {
    const original = ['a', 'b', 'c', 'd'];
    const shuffled = shuffle(original, identityRandomInt);

    expect(shuffled).toEqual(['a', 'b', 'c', 'd']);
    expect(shuffled).not.toBe(original);
    expect(() => shuffle(original, () => 999)).toThrow(RangeError);
  });

  it('does not log any assignment information during execution', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    try {
      const members = makeRangeMembers(5);
      const ok = createDraw(members, new Map());
      expect(ok.success).toBe(true);

      const failMembers = makeActiveMembers(['A', 'B', 'C']);
      const failEx: Exclusions = new Map([
        ['A', new Set(['B'])],
        ['B', new Set(['A'])],
      ]);
      const fail = createDraw(failMembers, failEx);
      expect(fail.success).toBe(false);

      expect(logSpy).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
      expect(debugSpy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('createDraw — brute-force reference oracle (small graphs)', () => {
  it('matches the brute-force solver across reproducible random exclusion graphs (n = 3..7)', () => {
    const rng = createSeededRandomInt(20261219);
    let solvableCount = 0;
    let unsolvableCount = 0;

    for (let trial = 0; trial < 150; trial += 1) {
      const n = 3 + rng(5); // 3..7 active members
      const members = makeRangeMembers(n);
      const exclusions = new Map<UserId, Set<UserId>>();

      // Use higher exclusion density on half the trials so both solvable and
      // unsolvable configurations are thoroughly exercised.
      const densityPct = trial % 2 === 0 ? 45 : 70;

      for (const giver of members) {
        const blocked = new Set<UserId>();
        for (const recipient of members) {
          if (recipient.userId === giver.userId) continue;
          if (rng(100) < densityPct) {
            blocked.add(recipient.userId);
          }
        }
        if (blocked.size > 0) {
          exclusions.set(giver.userId, blocked);
        }
      }

      const expectedSolvable = bruteForceHasPerfectMatching(members, exclusions);
      const result = createDraw(members, exclusions, {
        randomInt: createSeededRandomInt(trial + 1),
      });

      expect(result.success).toBe(expectedSolvable);

      if (result.success) {
        solvableCount += 1;
        expect(validateDraw(members, exclusions, result.assignments)).toEqual({ valid: true });
      } else {
        unsolvableCount += 1;
        expect(result.code).toBe('NO_VALID_MATCHING');
        expect('assignments' in result).toBe(false);
      }
    }

    // Ensure our generator actually exercised both outcomes.
    expect(solvableCount).toBeGreaterThan(0);
    expect(unsolvableCount).toBeGreaterThan(0);
  });
});
