# Matching Module (Person 2 — Phases 1 & 2)

Pure TypeScript Secret Santa matching engine for **The Memory Exchange**.
This module contains the bipartite graph builder, Fisher-Yates randomisation
utility, Kuhn's DFS augmenting-path matcher, and independent draw validator.

AWS Lambda handlers, DynamoDB persistence, API Gateway routes, and minimum-
disruption dropout repair (bitmask DP) are intentionally deferred to Phase 3.

---

## 1. Module Responsibility

- Validate room rosters and directed exclusion rules.
- Build a directed bipartite graph over `ACTIVE` participants.
- Generate a valid perfect matching where every active participant gives and
  receives exactly one gift with no self-matches or exclusion violations.
- Independently validate generated assignments without exposing pairings in
  error messages or logs.
- Remain completely decoupled from React, AWS, DynamoDB, HTTP, auth, and
  Person 3's gift composer.

---

## 2. File Structure

```text
backend/src/modules/matching/
├── algorithms/
│   ├── buildGraph.ts      # Validates inputs and constructs bipartite adjacency lists
│   ├── shuffle.ts         # Unbiased Fisher-Yates shuffle + Node CSPRNG default
│   ├── createDraw.ts      # Kuhn's DFS augmenting-path matching algorithm
│   └── validateDraw.ts    # Independent invariant checker for assignment pairs
├── tests/
│   ├── buildGraph.test.ts
│   ├── createDraw.test.ts
│   └── validateDraw.test.ts
├── types.ts               # Minimal domain types and discriminated unions
├── index.ts               # Public module barrel export
└── README.md
```

Frontend mock screens live separately under `src/features/matching/` and do **not**
import from this backend module.

---

## 3. Public Function Signatures

```ts
buildGraph(
  members: readonly Member[],
  exclusions?: Exclusions
): BuildGraphResult

shuffle<T>(
  items: readonly T[],
  randomInt?: RandomIntFn
): T[]

defaultRandomInt(maxExclusive: number): number

createDraw(
  members: readonly Member[],
  exclusions?: Exclusions,
  options?: DrawOptions
): DrawResult

validateDraw(
  members: readonly Member[],
  exclusions: Exclusions,
  assignments: readonly AssignmentPair[]
): ValidationResult

isValidMemberId(value: unknown): value is UserId
```

---

## 4. Input & Output Examples

Using fake participant IDs:

```ts
import { createDraw, type Exclusions, type Member } from './index';

const members: Member[] = [
  { userId: 'u-1', status: 'ACTIVE' },
  { userId: 'u-2', status: 'ACTIVE' },
  { userId: 'u-3', status: 'ACTIVE' },
];

const exclusions: Exclusions = new Map([
  ['u-3', new Set(['u-1'])], // u-3 cannot draw u-1
]);

const result = createDraw(members, exclusions);
```

Success result:

```ts
{
  success: true,
  assignments: [
    { giverId: 'u-1', recipientId: 'u-3' },
    { giverId: 'u-2', recipientId: 'u-1' },
    { giverId: 'u-3', recipientId: 'u-2' },
  ],
}
```

Failure result (never includes partial assignments):

```ts
{
  success: false,
  code: 'NO_VALID_MATCHING',
  message: 'No valid Secret Santa matching exists with the current exclusions.',
}
```

Error codes:
- `INVALID_MEMBER_ID` — empty, whitespace-padded, or control-character ID
- `DUPLICATE_MEMBER_ID` — repeated ID across active/dropped roster
- `INSUFFICIENT_MEMBERS` — fewer than 2 `ACTIVE` participants
- `INVALID_EXCLUSION` — exclusion references an unknown giver or target ID
- `NO_VALID_MATCHING` — no perfect matching satisfies the exclusions

---

## 5. Directed Exclusion Semantics

Exclusions are **directed** (`ReadonlyMap<UserId, ReadonlySet<UserId>>`):

- If `A` excludes `B`, `A` cannot draw `B`.
- `B` **can** still draw `A` unless `B` explicitly excludes `A`.
- Self-exclusions (`A -> A`) are redundant and safely ignored.
- Duplicate entries are deduplicated via `Set`.
- Exclusions referencing known `DROPPED` members are ignored during active matching.
- Unknown IDs (not present in `members`) are explicitly rejected with `INVALID_EXCLUSION`
  so stale or corrupted data is caught early.
- Reciprocal pairings (`A -> B` and `B -> A`) are permitted; there is no single-cycle constraint.

Note: `createDraw()` imposes **no** maximum room size. The future 12-member cap
applies only to the Phase 3 bitmask DP dropout-repair algorithm.

---

## 6. Bipartite Matching Explanation

With `n` active participants, model each person twice:

- Left partition: **givers**
- Right partition: **recipients**

A directed edge `i -> j` exists iff both `i` and `j` are `ACTIVE`, `i !== j`,
and `j` is not excluded by `i`.

A valid Secret Santa draw is a **perfect matching**: every giver has degree 1
and every recipient has degree 1 in the selected edge set.

### Randomisation Caveat

`createDraw()` uses an unbiased Fisher-Yates shuffle (defaulting to
`node:crypto`'s `randomInt`) on both giver order and each giver's candidate list.
This avoids naive `sort(() => Math.random() - 0.5)` bias, **but** randomising
traversal order in Kuhn's DFS does **not** guarantee a uniform distribution over
all possible perfect matchings of a constrained graph.

---

## 7. Worked Augmenting-Path Example

Members: `A`, `B`, `C`  
Exclusions: `C` excludes `A`.

Graph adjacency lists:
- `A -> [B, C]`
- `B -> [A, C]`
- `C -> [B]`

With fixed traversal order `A, B, C` (and candidate order as written above):

1. Match `A`: tries `B` (free) -> assigns `A -> B`.
2. Match `B`: tries `A` (free) -> assigns `B -> A`.
3. Match `C` (fresh `visited = {}`):
   - Tries `B`: marks `visited = {B}`. `B` is currently owned by `A`.
   - Recurse to relocate `A`:
     - `A` tries `B` -> skipped (already in `visited`).
     - `A` tries `C` -> marks `visited = {B, C}`. `C` is free!
     - Assign `A -> C`, return `true`.
   - Back at `C`: reassign `C -> B`, return `true`.

A naive greedy matcher fails at step 3, whereas Kuhn's DFS discovers the
augmenting path `C -> B -> A -> C` and produces the valid matching:

- `A -> C`
- `B -> A`
- `C -> B`

---

## 8. Complexity Analysis

For `n = |V|` active participants and `E <= n(n - 1)` valid directed edges:

- **Graph construction (`buildGraph`)**: `O(n^2)` time, `O(n^2)` space.
- **Matching (`createDraw`)**: `O(V * E)` worst-case time, which is `O(n^3)`
  for a dense bipartite graph.
- **Overall space**: `O(n^2)`, dominated by adjacency lists.
- **Validation (`validateDraw`)**: `O(n^2)` time (reuses graph validation) and
  `O(n^2)` space.

---

## 9. Running Tests

From the repository root (`CoatLoop/`):

```bash
# Run only matching tests
npx vitest run backend/src/modules/matching

# Run the entire test suite
npm test

# Type-check and build frontend + backend
npm run build
```

---

## 10. Integration Contract with Person 3 (`composer`)

Person 3's `ComposerRepository` (`backend/src/modules/composer/types.ts`) expects:

```ts
export interface ActiveAssignment {
  assignmentId: string;
  giverId: string;
  recipientId: string;
  recipientName: string;
  recipientWishlist: string | null;
}

getActiveAssignment(
  roomId: string,
  giverId: string
): Promise<ActiveAssignment | null>;
```

Key persistence rules for Phase 3:
- Shared table: `MemoryExchangeTable` with `PK = ROOM#<roomId>`.
- Assignment lookup key: `SK = ASSIGN#GIVER#<giverId>` (plus reverse index `SK = ASSIGN#RECIPIENT#<recipientId>`).
- Exclusions key: `SK = EXCL#<giverId>`.
- Person 3 ties card records to `SK = CARD#<assignmentId>`.
- Pure matching returns `{ giverId, recipientId }` only; the Phase 3 service layer
  attaches `assignmentId`, `recipientName`, and `recipientWishlist`.
- Unchanged pairings **must** keep their existing `assignmentId` during repair;
  changed pairings **must** receive a **new** `assignmentId` so old drafts or
  sealed gifts never transfer to a new recipient.

---

## 11. Pending Phase 3 & AWS Integration Tasks

- [ ] Minimum-disruption dropout repair (bitmask DP for rooms up to 12 active members)
- [ ] Sealed-card protection and reassignment consent handling
- [ ] DynamoDB repository (`EXCL#`, `ASSIGN#GIVER#`, `ASSIGN#RECIPIENT#`) with atomic transactions and conditional room version checks
- [ ] Enriched `getActiveAssignment` lookup joining member name and wishlist
- [ ] Authenticated Lambda handlers & API Gateway routes:
  - `PUT /rooms/{id}/me/exclusions`
  - `POST /rooms/{id}/draw` (host-only)
  - `POST /rooms/{id}/repair` (host-only)
  - `GET /rooms/{id}/me/draw` (caller's own assignment only)
- [ ] Wire `src/features/matching/` components to live APIs (removing mock data)
- [ ] Ensure no complete assignment list is ever returned to browsers or logged
