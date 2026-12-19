# Matching Module (Person 2 — Phases 1, 2 & 3)

Pure TypeScript Secret Santa matching and dropout-repair engine for **The Memory Exchange**.

- **Phases 1 & 2:** Bipartite graph builder, Fisher-Yates randomisation utility, Kuhn's DFS augmenting-path initial matcher, and independent draw validator.
- **Phase 3:** Minimum-disruption dropout repair using a `0 / 1 / Infinity` cost matrix, memoized bitmask dynamic programming, sealed-card protection, two-stage feasibility check, and assignment ID lifecycle management.

AWS Lambda handlers, DynamoDB persistence, API Gateway routes, authentication, and real consent collection are intentionally deferred to later integration phases.

---

## 1. Module Responsibility

- Validate room rosters, directed exclusion rules, and pre-dropout assignment snapshots.
- Build a directed bipartite graph over `ACTIVE` participants.
- Generate a valid initial perfect matching (`createDraw`) with no room-size cap.
- Repair assignments after a participant drops out (`repairDraw`) while **minimising the number of surviving givers whose recipient changes**.
- Protect unaffected sealed assignments and detect when author consent is required.
- Manage stable `assignmentId` lifecycles so old drafts/sealed cards never transfer to a new recipient.
- Remain completely decoupled from React, AWS, DynamoDB, HTTP, auth, and Person 3's gift composer.

---

## 2. File Structure

```text
backend/src/modules/matching/
├── algorithms/
│   ├── buildGraph.ts        # Phase 2: validates inputs and builds bipartite adjacency lists
│   ├── shuffle.ts           # Phase 2: unbiased Fisher-Yates shuffle + Node CSPRNG default
│   ├── createDraw.ts        # Phase 2: Kuhn's DFS augmenting-path initial matching
│   ├── validateDraw.ts      # Phase 2: independent invariant checker
│   ├── buildCostMatrix.ts   # Phase 3: deterministic 0 / 1 / Infinity cost matrix builder
│   ├── minCostMatching.ts   # Phase 3: memoized bitmask DP minimum-cost perfect matching
│   └── repairDraw.ts        # Phase 3: dropout repair orchestration, consent check & ID lifecycle
├── tests/
│   ├── buildGraph.test.ts
│   ├── createDraw.test.ts
│   ├── validateDraw.test.ts
│   ├── buildCostMatrix.test.ts
│   ├── minCostMatching.test.ts
│   ├── repairDraw.test.ts
│   └── repairOptimality.test.ts
├── types.ts                 # Domain types, error codes, MAX_REPAIR_PARTICIPANTS
├── index.ts                 # Public module barrel export
└── README.md
```

Frontend mock screens live separately under `src/features/matching/` and do **not** import from this backend module.

---

## 3. Public Function Signatures

```ts
// Phase 2
buildGraph(members: readonly Member[], exclusions?: Exclusions): BuildGraphResult
shuffle<T>(items: readonly T[], randomInt?: RandomIntFn): T[]
defaultRandomInt(maxExclusive: number): number
createDraw(members: readonly Member[], exclusions?: Exclusions, options?: DrawOptions): DrawResult
validateDraw(members: readonly Member[], exclusions: Exclusions, assignments: readonly AssignmentPair[]): ValidationResult
isValidMemberId(value: unknown): value is UserId

// Phase 3
buildCostMatrix(
  graph: MatchingGraph,
  previousRecipientByGiver: ReadonlyMap<UserId, UserId>,
  protectedGivers: ReadonlySet<UserId>
): CostMatrixResult

solveMinCostMatching(matrix: readonly (readonly number[])[]): MinCostMatchingResult

repairDraw(input: RepairInput, options?: RepairOptions): RepairResult

toRepairSummary(result: RepairSuccess): RepairSummary
```

---

## 4. Phase 2 — Initial Matching (`createDraw`)

- With `n` active participants, construct a directed bipartite graph (givers on the left, recipients on the right).
- Edge `i -> j` exists iff both are `ACTIVE`, `i !== j`, and `j` is not excluded by `i`.
- Exclusions are **directed**: if `A` excludes `B`, `B` may still draw `A`.
- Unknown exclusion IDs are rejected with `INVALID_EXCLUSION`; known `DROPPED` members referenced in exclusions are ignored for active matching; self-exclusions are ignored.
- Reciprocal pairings (`A -> B` and `B -> A`) are allowed; no single-cycle requirement.
- `createDraw()` uses Kuhn's augmenting-path DFS after Fisher-Yates shuffling giver order and candidate lists (defaulting to `node:crypto`'s `randomInt`).
  - Note: randomising traversal order does **not** guarantee a uniform distribution over all possible perfect matchings.
- `createDraw()` imposes **no** maximum room size.

---

## 5. Phase 3 — Minimum-Disruption Dropout Repair (`repairDraw`)

### Problem Statement

A room in `DRAWN` phase loses an active participant `B`. We must remove `B` as both giver and recipient and produce a new valid matching over the surviving `n` participants that **minimises the number of surviving givers whose recipient changes**.

### Why not redraw? Why not direct splice?

- **Full redraw (`createDraw`)** discards existing pairings and may force many participants who already started or sealed gifts to rewrite them.
- **Direct predecessor-successor splice** (`pred(B) -> succ(B)`) works for a simple cycle with no conflicting exclusions (Scenario 1), **but fails** when:
  - `pred(B)` excludes `succ(B)` (Scenario 2), or
  - `B` belongs to a reciprocal pair `A <-> B`, where splicing would give `A -> A` (Scenario 3).

### Cost Matrix Formulation

`buildCostMatrix()` sorts surviving participant IDs deterministically (code-unit order) so rows (givers) and columns (recipients) share one axis:

| Cost | Condition |
| --- | --- |
| `0` | Valid edge and `recipient === previousRecipient` (unchanged) |
| `1` | Valid edge and `recipient !== previousRecipient` (changed) |
| `Infinity` | Self-assignment, directed exclusion violation, ineligible recipient, or changing a protected `SEALED` assignment |

If a protected giver's previous recipient dropped out, their entire row is `Infinity`, naturally making Stage 1 infeasible without arbitrary large penalty constants.

### Bitmask DP Recurrence & Memoization

Let `n` be the number of surviving participants (`n <= MAX_REPAIR_PARTICIPANTS = 12`).

- State: `dp(giverIndex, mask)` = minimum change cost to assign givers `giverIndex..n-1` using recipients whose bit is **0** in `mask`.
- Invariant: every transition assigns one previously unused recipient bit, so `giverIndex === popcount(mask)`. Memoization and choice tables are indexed solely by `mask` (`Float64Array(2^n)` and `Int16Array(2^n)`).
- Base case: `giverIndex === n` returns `0` if `mask === (1 << n) - 1`, else `Infinity`.
- Transition:
  ```text
  dp(i, mask) = min over j where (mask & (1 << j)) === 0 and cost[i][j] < Infinity:
                  cost[i][j] + dp(i + 1, mask | (1 << j))
  ```
- Why memoization works: different partial assignments of givers `0..i-1` that consume the same subset of recipients share the exact same remaining subproblem for `i..n-1`.
- Deterministic tie-breaking: scan `j = 0..n-1` and update best only on strict `<`.
- Reconstruction: follow `choice[mask]` starting from `giverIndex = 0, mask = 0`, validating the result with `validateDraw()` and checking `changedCount === minCost` before generating any IDs.

### Worked Example (Scenario 2 — 4 Survivors)

Initial cycle: `A -> B`, `B -> C`, `C -> D`, `D -> E`, `E -> A`.  
`B` drops out. `A` excludes `C`. `C -> D` is `SEALED`.

Cost matrix (`A, C, D, E`):

| Giver \ Recip | A | C | D | E |
| --- | --- | --- | --- | --- |
| **A** | ∞ | ∞ | 1 | 1 |
| **C** *(sealed → D)* | ∞ | ∞ | **0** | ∞ |
| **D** *(was E)* | 1 | 1 | ∞ | 0 |
| **E** *(was A)* | **0** | 1 | 1 | ∞ |

Optimal matching: `A -> E` (1), `C -> D` (0, locked), `D -> C` (1), `E -> A` (0) → **`minimumCost = 2`**, `preservedCount = 2`, `changedCount = 2`.

### Sealed Gift Protection & Two-Stage Feasibility Check

- **Case A (unaffected `SEALED`, both survive):** locked (`Infinity` for any other recipient); preserves `assignmentId` and `cardStatus`.
- **Case B (recipient of a `SEALED` card drops out):** locked row becomes all `Infinity`, so Stage 1 fails.
- **Case C (author of a `SEALED` card drops out):** outgoing assignment is excluded from optimisation and listed in `removedAssignmentIds`. Its card remains private and detached *(product assumption requiring team alignment)*.

Two-stage check:
1. **Stage 1:** Solve bitmask DP with all surviving `SEALED` assignments locked.
2. **Stage 2 (diagnostic only):** If Stage 1 is infeasible, check relaxed feasibility with `createDraw()` (still respecting membership and directed exclusions).
   - Feasible relaxed → return `SEALED_CONSENT_REQUIRED`.
   - Infeasible relaxed → return `NO_VALID_REPAIR`.
   - The diagnostic matching is never returned, persisted, logged, or assigned IDs.

### Assignment ID Lifecycle

Generated **only** after an optimal valid solution is verified:
- **Unchanged giver:** retains existing `assignmentId` and `cardStatus`.
- **Changed giver:** mints a new unique `assignmentId` (bounded retry on collision, failing with `ASSIGNMENT_ID_COLLISION`), sets `cardStatus: 'NONE'`, records old ID in `supersededAssignmentIds` and new ID in `newAssignmentIds`. Old card contents never transfer.
- **Dropped giver:** outgoing ID recorded in `removedAssignmentIds`.

Use `toRepairSummary(result)` to expose only aggregate counts (`{ preservedCount, changedCount, requiresConsent }`) to hosts or browsers.

---

## 6. Complexity & Supported Limits

| Function | Worst-case Time | Space |
| --- | --- | --- |
| `buildGraph` | `O(n²)` | `O(n²)` |
| `createDraw` (Kuhn's DFS) | `O(V · E)` = `O(n³)` dense | `O(n²)` |
| `validateDraw` | `O(n²)` | `O(n²)` |
| `buildCostMatrix` | `O(n²)` | `O(n²)` |
| `solveMinCostMatching` (Bitmask DP) | `O(n · 2^n)` | `O(2^n + n²)` (plus `O(n)` recursion stack) |

- `MAX_REPAIR_PARTICIPANTS = 12` caps the exponential DP solver (checked **before** allocating arrays or bit shifts, returning `ROOM_SIZE_EXCEEDED`).
- Person 1 must align maximum room size with `MAX_REPAIR_PARTICIPANTS` if dropout repair is guaranteed for every room.
- Measured runtime (dense graphs, Node `v22.17.0`, Intel Core i5-13420H): ~0.05 ms (`n=4`), ~0.09 ms (`n=6, 8`), ~0.20 ms (`n=10`), ~1.06 ms (`n=12`).

---

## 7. Running Tests

From `CoatLoop/`:

```bash
# Run only matching tests (Phases 2 & 3)
npx vitest run backend/src/modules/matching

# Run the entire test suite
npm test

# Type-check frontend + backend and build
npm run build
```

---

## 8. Phase 5A — Service Layer, Repository Pattern & Handlers

Architecture:

```text
API Handler (saveExclusions / startDraw / getMyDraw / repairAssignments)
    -> MatchingService (auth, roles, lifecycle, IDs, atomic commands)
        -> Pure Algorithms (createDraw / repairDraw / validateDraw / toRepairSummary)
        -> MatchingRepository interface (AWS-independent)
            -> InMemoryMatchingRepository (current local/test adapter)
            -> DynamoDBMatchingRepository (future Phase 5B adapter)
```

Added directories under `backend/src/modules/matching/`:
- `repositories/matchingRepository.ts` — Provisional contracts (`MatchingRoom`, `MatchingMember`, `AssignmentRecord`, `CardSnapshot`, `ActiveAssignmentView`), atomic command objects (`SaveExclusionsCommand`, `CommitDrawCommand`, `CommitRepairCommand`), and the `MatchingRepository` interface.
- `repositories/inMemoryMatchingRepository.ts` — Room-scoped, defensive-copying in-memory adapter with synchronous validate-then-publish critical sections and separate test-only fixture helpers. *(Simulates DynamoDB semantics locally; never use as a production fallback.)*
- `services/matchingService.ts` — Dependency-injected `MatchingService` enforcing `AuthContext`, host-only actions, lifecycle checks, privacy-safe DTOs, and trusted server-side `getActiveAssignment(roomId, giverId)`.
- `handlers/` — Four thin callable handlers matching Person 3's `ApiResult` convention (`{ statusCode, body }`):
  - `PUT /rooms/{id}/me/exclusions` → `saveExclusionsHandler`
  - `POST /rooms/{id}/draw` → `startDrawHandler`
  - `GET /rooms/{id}/me/draw` → `getMyDrawHandler`
  - `POST /rooms/{id}/repair` → `repairAssignmentsHandler`

### Future DynamoDB Mapping (`MemoryExchangeTable`)

All records share partition key `PK = ROOM#<roomId>`:

| Sort Key | Owner / Status | Mapped Operations |
| --- | --- | --- |
| `META` | Provisional (Person 1) | `getRoom`, conditional phase/version updates in `saveExclusionsConditional`, `commitDraw`, `commitRepair` |
| `MEMBER#<userId>` | Provisional (Person 1) | `getMember`, roster snapshot reads, conditional `status = DROPPED` update in `commitRepair` |
| `EXCL#<giverId>` | Person 2 | `saveExclusionsConditional` (conditional on room `phase = LOBBY` and `version`), snapshot reads |
| `ASSIGN#GIVER#<giverId>` | Confirmed contract with Person 3 | `getActiveAssignment`, `commitDraw`, `commitRepair` (never issue both `Delete` and `Put` for the same key) |
| `ASSIGN#RECIPIENT#<recipientId>` | Person 2 | `getIncomingAssignment`, `commitDraw`, `commitRepair` |
| `CARD#<assignmentId>` | Confirmed contract with Person 3 | Read-only `ConditionCheck` on existence (`attribute_not_exists`), `status`, and `version` during `commitRepair` |

### Conditional Write & Concurrency Rules (Phase 5B)

- Combine conditions directly with writes inside `TransactWriteItems` where possible, and never emit multiple transaction actions targeting the same item.
- `commitDraw`: assert `phase = LOBBY`, `version = expectedRoomVersion`, active member list unchanged, exclusions unchanged; write all outgoing + incoming assignments and flip `phase = DRAWN`.
- `commitRepair`: assert `phase = DRAWN`, `version = expectedRoomVersion`, `droppedUserId` is `ACTIVE`, active members/exclusions/assignment IDs match snapshot, and every `expectedCardState` matches existence/status/version; mark dropped member `DROPPED`; remove only `droppedUserId`'s outgoing/incoming keys; upsert final surviving assignments; never touch `CARD#` items.
- **Person 3 composer contract:** `ComposerRepository.saveDraft` / `sealCard` must continue checking active `assignmentId` atomically so a stale draft cannot write after reassignment.
- **Post-reveal note:** `getMyDraw` returns only the caller's own recipient in both `DRAWN` and `REVEALED`; incoming sender reveal is owned by Person 4.

### Confirmed vs Provisional Contracts

- **Confirmed (Person 3):** `ActiveAssignment` (`{ assignmentId, giverId, recipientId, recipientName, recipientWishlist }`), `getActiveAssignment(roomId, giverId)`, `SK = ASSIGN#GIVER#<giverId>`, `SK = CARD#<assignmentId>`, `CardRecord.status` (`'DRAFT' | 'SEALED'`).
- **Provisional (pending Person 1 confirmation):** `MatchingRoom` (`META` shape), `MatchingMember` (`MEMBER#` shape, `wishlist: string | null`), `AuthContext` (`userId` from Cognito `sub`), room capacity alignment with `MAX_REPAIR_PARTICIPANTS = 12`.

Pending Phase 5B tasks:
- [ ] Implement `DynamoDBMatchingRepository` using `TransactWriteItems`
- [ ] Wire Cognito JWT verification middleware (Person 1) to populate `AuthContext`
- [ ] Wire Lambda / API Gateway routes for the four handlers
- [ ] Implement real author-consent workflow for `SEALED_CONSENT_REQUIRED`
- [ ] Align room capacity with `MAX_REPAIR_PARTICIPANTS = 12` (coordination with Person 1)
- [ ] Connect `src/features/matching/` frontend components to live APIs
