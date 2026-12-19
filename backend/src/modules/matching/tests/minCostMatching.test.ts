import { describe, expect, it } from 'vitest';
import { solveMinCostMatching } from '../algorithms/minCostMatching';
import { MAX_REPAIR_PARTICIPANTS } from '../types';

const INF = Number.POSITIVE_INFINITY;

describe('solveMinCostMatching', () => {
  it('finds the exact minimum-cost perfect matching on a 4x4 matrix', () => {
    // 0 -> 1 (0), 1 -> 2 (0), 2 -> 3 (0), 3 -> 0 (0) is already optimal with cost 0.
    const zeroCostMatrix = [
      [INF, 0, 1, 1],
      [1, INF, 0, 1],
      [1, 1, INF, 0],
      [0, 1, 1, INF],
    ];
    const zeroResult = solveMinCostMatching(zeroCostMatrix);
    expect(zeroResult).toEqual({
      feasible: true,
      minCost: 0,
      assignment: [1, 2, 3, 0],
    });

    // Forced 2-change optimum (Scenario 2 reduced matrix: A, C, D, E after B drops, A excludes C, C locked to D)
    const scenario2Matrix = [
      [INF, INF, 1, 1], // A
      [INF, INF, 0, INF], // C (locked to D)
      [1, 1, INF, 1], // D (previously E)
      [0, 1, 1, INF], // E (previously A)
    ];
    const result = solveMinCostMatching(scenario2Matrix);
    expect(result.feasible).toBe(true);
    if (!result.feasible) return;
    expect(result.minCost).toBe(2);
    // Deterministic earliest tie-break: A->E(3), C->D(2), D->C(1), E->A(0)
    expect(result.assignment).toEqual([3, 2, 1, 0]);
  });

  it('uses deterministic tie-breaking across repeated calls', () => {
    const symmetric = [
      [INF, 1, 1],
      [1, INF, 1],
      [1, 1, INF],
    ];
    const first = solveMinCostMatching(symmetric);
    const second = solveMinCostMatching(symmetric);

    expect(first).toEqual(second);
    expect(first).toEqual({
      feasible: true,
      minCost: 3,
      assignment: [1, 2, 0],
    });
  });

  it('reports INFEASIBLE when no perfect matching exists even if every row has a finite entry', () => {
    const hallViolation = [
      [INF, INF, 1],
      [INF, INF, 1],
      [1, 1, INF],
    ];
    expect(solveMinCostMatching(hallViolation)).toEqual({
      feasible: false,
      reason: 'INFEASIBLE',
    });
  });

  it('enforces MAX_REPAIR_PARTICIPANTS guard before allocating exponential arrays', () => {
    const oversized = MAX_REPAIR_PARTICIPANTS + 1;
    const matrix = Array.from({ length: oversized }, (_, i) =>
      Array.from({ length: oversized }, (_, j) => (i === j ? INF : 1))
    );
    expect(solveMinCostMatching(matrix)).toEqual({
      feasible: false,
      reason: 'ROOM_SIZE_EXCEEDED',
    });
  });

  it('rejects empty, non-square, NaN, and negative-cost matrices', () => {
    expect(solveMinCostMatching([])).toEqual({
      feasible: false,
      reason: 'INVALID_MATRIX',
    });
    expect(solveMinCostMatching([[0, 1]])).toEqual({
      feasible: false,
      reason: 'INVALID_MATRIX',
    });
    expect(
      solveMinCostMatching([
        [0, Number.NaN],
        [1, 0],
      ])
    ).toEqual({
      feasible: false,
      reason: 'INVALID_MATRIX',
    });
    expect(
      solveMinCostMatching([
        [-1, 1],
        [1, 0],
      ])
    ).toEqual({
      feasible: false,
      reason: 'INVALID_MATRIX',
    });
  });

  it('solves a dense 12x12 matrix cleanly', () => {
    const n = MAX_REPAIR_PARTICIPANTS;
    const matrix = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        if (i === j) return INF;
        return j === (i + 1) % n ? 0 : 1;
      })
    );
    // Simulate member 0 dropping by breaking only member n-1's edge to 0 -> make it point to 1
    matrix[n - 1][1] = 1;
    const result = solveMinCostMatching(matrix);
    expect(result.feasible).toBe(true);
    if (!result.feasible) return;
    expect(result.minCost).toBe(0);
    expect(new Set(result.assignment).size).toBe(n);
  });
});
