import { describe, expect, it } from 'vitest';
import { buildGraph } from '../algorithms/buildGraph';
import type { Exclusions, Member } from '../types';

function active(userId: string, displayName?: string): Member {
  return { userId, displayName, status: 'ACTIVE' };
}

function dropped(userId: string, displayName?: string): Member {
  return { userId, displayName, status: 'DROPPED' };
}

describe('buildGraph', () => {
  it('builds the expected directed bipartite graph for the worked A, B, C example', () => {
    const members: Member[] = [active('A'), active('B'), active('C')];
    const exclusions: Exclusions = new Map([
      ['A', new Set()],
      ['B', new Set()],
      ['C', new Set(['A'])],
    ]);

    const result = buildGraph(members, exclusions);
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.graph.activeMemberIds).toEqual(['A', 'B', 'C']);
    expect(result.graph.adjacency.get('A')).toEqual(['B', 'C']);
    expect(result.graph.adjacency.get('B')).toEqual(['A', 'C']);
    expect(result.graph.adjacency.get('C')).toEqual(['B']);
  });

  it('rejects empty member list and fewer than two active members', () => {
    const emptyResult = buildGraph([], new Map());
    expect(emptyResult.success).toBe(false);
    if (!emptyResult.success) {
      expect(emptyResult.code).toBe('INSUFFICIENT_MEMBERS');
    }

    const oneActive = buildGraph([active('A')], new Map());
    expect(oneActive.success).toBe(false);
    if (!oneActive.success) {
      expect(oneActive.code).toBe('INSUFFICIENT_MEMBERS');
    }

    const oneActiveOneDropped = buildGraph([active('A'), dropped('B')], new Map());
    expect(oneActiveOneDropped.success).toBe(false);
    if (!oneActiveOneDropped.success) {
      expect(oneActiveOneDropped.code).toBe('INSUFFICIENT_MEMBERS');
    }
  });

  it('rejects duplicate member IDs across active and dropped participants', () => {
    const activeDup = buildGraph([active('A'), active('A'), active('B')], new Map());
    expect(activeDup.success).toBe(false);
    if (!activeDup.success) {
      expect(activeDup.code).toBe('DUPLICATE_MEMBER_ID');
    }

    const crossStatusDup = buildGraph([active('A'), dropped('A'), active('B')], new Map());
    expect(crossStatusDup.success).toBe(false);
    if (!crossStatusDup.success) {
      expect(crossStatusDup.code).toBe('DUPLICATE_MEMBER_ID');
    }
  });

  it('rejects empty, whitespace-only, padded, or control-character member IDs', () => {
    const invalidIds = ['', '   ', ' A', 'A ', 'A\nB', 'A\tB', 'A\u0000B'];

    for (const badId of invalidIds) {
      const result = buildGraph([active(badId), active('B')], new Map());
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.code).toBe('INVALID_MEMBER_ID');
      }
    }
  });

  it('rejects unknown exclusion references (both giver and target)', () => {
    const members: Member[] = [active('A'), active('B')];

    const unknownGiver = buildGraph(members, new Map([['Z', new Set(['A'])]]));
    expect(unknownGiver.success).toBe(false);
    if (!unknownGiver.success) {
      expect(unknownGiver.code).toBe('INVALID_EXCLUSION');
    }

    const unknownTarget = buildGraph(members, new Map([['A', new Set(['Z'])]]));
    expect(unknownTarget.success).toBe(false);
    if (!unknownTarget.success) {
      expect(unknownTarget.code).toBe('INVALID_EXCLUSION');
    }
  });

  it('ignores redundant self-exclusions and exclusions referencing known dropped members', () => {
    const members: Member[] = [active('A'), active('B'), active('C'), dropped('D')];
    const exclusions: Exclusions = new Map([
      ['A', new Set(['A', 'D'])],
      ['D', new Set(['B'])],
    ]);

    const result = buildGraph(members, exclusions);
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.graph.activeMemberIds).toEqual(['A', 'B', 'C']);
    expect(result.graph.adjacency.has('D')).toBe(false);
    expect(result.graph.adjacency.get('A')).toEqual(['B', 'C']);
    expect(result.graph.adjacency.get('B')).toEqual(['A', 'C']);
    expect(result.graph.adjacency.get('C')).toEqual(['A', 'B']);
  });

  it('preserves directed exclusion semantics and deduplicates repeated entries', () => {
    const members: Member[] = [active('A'), active('B'), active('C')];
    // Duplicate entries are naturally deduplicated by Set construction.
    const exclusions: Exclusions = new Map([['A', new Set(['B', 'B'])]]);

    const result = buildGraph(members, exclusions);
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.graph.adjacency.get('A')).toEqual(['C']);
    // B may still draw A because exclusions are directed.
    expect(result.graph.adjacency.get('B')).toEqual(['A', 'C']);
  });

  it('does not mutate caller-owned members or exclusions', () => {
    const members: Member[] = [active('A'), active('B'), active('C'), dropped('D')];
    const excludedForA = new Set(['B', 'D', 'A']);
    const exclusions: Exclusions = new Map([['A', excludedForA]]);

    const membersSnapshot = members.map((m) => ({ ...m }));
    const exclusionsSnapshot = Array.from(excludedForA);

    const result = buildGraph(members, exclusions);
    expect(result.success).toBe(true);
    expect(members).toEqual(membersSnapshot);
    expect(Array.from(excludedForA)).toEqual(exclusionsSnapshot);
  });
});
