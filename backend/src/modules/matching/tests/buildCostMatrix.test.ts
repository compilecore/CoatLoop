import { describe, expect, it } from 'vitest';
import { buildCostMatrix } from '../algorithms/buildCostMatrix';
import { buildGraph } from '../algorithms/buildGraph';
import type { Exclusions, Member, UserId } from '../types';

const INF = Number.POSITIVE_INFINITY;

describe('buildCostMatrix', () => {
  it('sorts participant IDs deterministically and assigns 0 / 1 / Infinity costs', () => {
    const members: Member[] = [
      { userId: 'C', status: 'ACTIVE' },
      { userId: 'A', status: 'ACTIVE' },
      { userId: 'D', status: 'ACTIVE' },
    ];
    const exclusions: Exclusions = new Map([['A', new Set(['C'])]]);
    const graphResult = buildGraph(members, exclusions);
    expect(graphResult.success).toBe(true);
    if (!graphResult.success) return;

    const previous = new Map<UserId, UserId>([
      ['A', 'D'],
      ['C', 'D'],
      ['D', 'A'],
    ]);
    const protectedGivers = new Set<UserId>(['C']);

    const { participantIds, matrix } = buildCostMatrix(
      graphResult.graph,
      previous,
      protectedGivers
    );

    expect(participantIds).toEqual(['A', 'C', 'D']);
    // A: self=Inf, C excluded=Inf, D unchanged=0
    expect(matrix[0]).toEqual([INF, INF, 0]);
    // C (protected to D): A locked=Inf, self=Inf, D unchanged=0
    expect(matrix[1]).toEqual([INF, INF, 0]);
    // D: A unchanged=0, C changed=1, self=Inf
    expect(matrix[2]).toEqual([0, 1, INF]);
  });

  it('fills a protected giver row with Infinity when their previous recipient dropped out', () => {
    const members: Member[] = [
      { userId: 'A', status: 'ACTIVE' },
      { userId: 'C', status: 'ACTIVE' },
      { userId: 'D', status: 'ACTIVE' },
    ];
    const graphResult = buildGraph(members, new Map());
    expect(graphResult.success).toBe(true);
    if (!graphResult.success) return;

    // A was previously matched to B, who has dropped out, and A's card is SEALED.
    const previous = new Map<UserId, UserId>([
      ['A', 'B'],
      ['C', 'D'],
      ['D', 'A'],
    ]);
    const protectedGivers = new Set<UserId>(['A']);

    const { matrix } = buildCostMatrix(graphResult.graph, previous, protectedGivers);
    expect(matrix[0]).toEqual([INF, INF, INF]);
  });

  it('does not mutate caller-owned graph, maps, or sets', () => {
    const members: Member[] = [
      { userId: 'Z', status: 'ACTIVE' },
      { userId: 'A', status: 'ACTIVE' },
    ];
    const graphResult = buildGraph(members, new Map());
    expect(graphResult.success).toBe(true);
    if (!graphResult.success) return;

    const orderBefore = graphResult.graph.activeMemberIds.slice();
    const previous = new Map<UserId, UserId>([
      ['Z', 'A'],
      ['A', 'Z'],
    ]);
    const protectedGivers = new Set<UserId>(['A']);

    buildCostMatrix(graphResult.graph, previous, protectedGivers);

    expect(graphResult.graph.activeMemberIds).toEqual(orderBefore);
    expect(Array.from(previous.entries())).toEqual([
      ['Z', 'A'],
      ['A', 'Z'],
    ]);
    expect(Array.from(protectedGivers)).toEqual(['A']);
  });
});
