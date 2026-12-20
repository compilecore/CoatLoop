# Matching Module (Person 2) — AWS DynamoDB & Lambda Integration Guide

## 1. Environment Variables & AWS Configuration

- **Region:** `ap-south-1` (overridable via standard `AWS_REGION`, defaults to `ap-south-1` in `DynamoDBMatchingRepository`)
- **DynamoDB Table Name:** `MemoryExchangeTable`
- **Partition Key / Sort Key:** `PK` (String), `SK` (String)
- **Required Lambda Environment Variables:**
  ```text
  TABLE_NAME=MemoryExchangeTable
  ```
- **Optional:** `AWS_REGION=ap-south-1` (automatically set by AWS Lambda runtime)
- **Credentials:** Uses the AWS SDK v3 default credential provider chain (IAM execution role in Lambda). Never hardcode access keys or account IDs.
- **Fail-closed configuration:** `DynamoDBMatchingRepository` and `createDynamoMatchingRepositoryFromEnv()` require a non-empty `TABLE_NAME` and throw `MatchingRepositoryError('CONFIGURATION')` if missing. They never fall back to `InMemoryMatchingRepository`.

## 2. Required SDK Dependencies

Already present in `package.json`:
- `@aws-sdk/client-dynamodb` (`^3.1194.0`)
- `@aws-sdk/lib-dynamodb` (`^3.1194.0`)

## 3. DynamoDB Schema (`MemoryExchangeTable`)

All room items share `PK = ROOM#<roomId>`:

| Sort Key (`SK`) | Owner | Read / Written by Matching |
| --- | --- | --- |
| `META` | Person 1 (`rooms`) | Read (`Get`, `Query`); conditional partial `Update` on `phase`, `version`, `memberCount` |
| `MEMBER#<userId>` | Person 1 (`rooms`) | Read (`Get`, `Query`); conditional partial `Update` (`SET #status = :dropped`) on repair |
| `EXCL#<giverId>` | Person 2 (`matching`) | Read (`Query`); `Put` or `Delete` in `saveExclusionsConditional`; `ConditionCheck` in draw/repair |
| `ASSIGN#GIVER#<giverId>` | Person 2 (`matching`) | Read (`Get`, `Query`); `Put`/`Delete`/`ConditionCheck` in draw/repair; read by Person 3 |
| `ASSIGN#RECIPIENT#<recipientId>` | Person 2 (`matching`) | Read (`Get`); `Put`/`Delete`/`ConditionCheck` in draw/repair |
| `CARD#<assignmentId>` | Person 3 (`composer`) | Read (`Query` with `ProjectionExpression` for `status`, `version` only); `ConditionCheck` only in repair |

## 4. Repository Initialization

```ts
import {
  DynamoDBMatchingRepository,
  MatchingService,
  createDynamoMatchingRepositoryFromEnv,
} from './backend/src/modules/matching';

// Reads process.env.TABLE_NAME (throws MatchingRepositoryError if missing)
// and reuses a singleton DynamoDBDocumentClient across Lambda invocations.
const repo = createDynamoMatchingRepositoryFromEnv();
const service = new MatchingService({ repo });

// Or inject explicit client/tableName in tests:
const customRepo = new DynamoDBMatchingRepository({
  tableName: 'MemoryExchangeTable',
  region: 'ap-south-1',
  client: injectedDocClient,
});
```

## 5. Required IAM Permissions

Scoped to `MemoryExchangeTable` ARN (`arn:aws:dynamodb:ap-south-1:<ACCOUNT_ID>:table/MemoryExchangeTable`):
- `dynamodb:GetItem` (`getRoom`, `getMember`, `getActiveAssignment`, `getIncomingAssignment`)
- `dynamodb:Query` (`getMatchingSnapshot` with `PK = :pk`, paginated via `LastEvaluatedKey`)
- `dynamodb:PutItem` (`EXCL#`, `ASSIGN#GIVER#`, `ASSIGN#RECIPIENT#` inside `TransactWriteItems`)
- `dynamodb:UpdateItem` (`META` and `MEMBER#` partial updates inside `TransactWriteItems`)
- `dynamodb:DeleteItem` (`EXCL#` clear, dropped `ASSIGN#GIVER#` / `ASSIGN#RECIPIENT#` inside `TransactWriteItems`)
- `dynamodb:ConditionCheckItem` (`MEMBER#`, `EXCL#`, `CARD#`, unchanged `ASSIGN#` inside `TransactWriteItems`)

*(Note: DynamoDB evaluates `PutItem`, `UpdateItem`, `DeleteItem`, and `ConditionCheckItem` IAM actions for each item inside `TransactWriteItems`.)*

## 6. Shared Lambda Router Integration Snippet

`backend/src/modules/matching/lambdaRouter.ts` exports `handleMatchingEvent(event)`, returning `null` for non-matching routes (matching Person 3's `handleComposerEvent` convention):

```ts
import { handleComposerEvent } from './modules/composer/lambdaRouter';
import { handleMatchingEvent } from './modules/matching/lambdaRouter';

export const handler = async (event: HttpApiEvent) => {
  const matchingResponse = await handleMatchingEvent(event);
  if (matchingResponse) return matchingResponse;

  const composerResponse = await handleComposerEvent(event);
  if (composerResponse) return composerResponse;

  return {
    statusCode: 404,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Route not found.' }),
  };
};
```

### Supported Matching Routes

| Method | Path | Auth | Handler |
| --- | --- | --- | --- |
| `PUT` | `/rooms/{id}/me/exclusions` | Cognito JWT (`sub`) | `saveExclusionsHandler` |
| `POST` | `/rooms/{id}/draw` | Cognito JWT (`sub`) + Host | `startDrawHandler` |
| `GET` | `/rooms/{id}/me/draw` | Cognito JWT (`sub`) | `getMyDrawHandler` |
| `POST` | `/rooms/{id}/repair` | Cognito JWT (`sub`) + Host | `repairAssignmentsHandler` |

- **Authentication Context:** Extracted strictly from `event.requestContext?.authorizer?.jwt?.claims?.sub`. Requests missing a verified `sub` fail with `401 UNAUTHENTICATED`. No `x-dev-user-id` bypass exists in the matching router.
- **No Trust in Client Flags:** `userId`, `hostId`, `isHost`, `force`, `ignoreSealedCards`, and `consentGranted` in headers/body are ignored or rejected.

## 7. Teammate Contracts, Wishlist Normalization & Incompatibilities

### Room Metadata (`META`)
- Person 1 writes: `{ roomId, roomName, hostId, phase, budget, revealAt, inviteCode, inviteExpiresAt, memberCount, version, createdAt }`.
- Matching preserves all Person 1 attributes via partial `UpdateExpression` (never overwriting `META` or `MEMBER#` with `Put`).
- On `commitDraw`: sets `phase = 'DRAWN'`, increments `version`, checks `memberCount = expectedMemberCount`.
- On `commitRepair`: increments `version`, decrements `memberCount = memberCount - 1`, sets `MEMBER#<droppedUserId>.status = 'DROPPED'`.

### Wishlist Normalization & Freshness
- Person 1 stores `MEMBER#<userId>.wishlist` as `string[]` (max 20 items).
- `dynamoMappers.ts` (`normalizeWishlist`) joins non-empty trimmed items with `", "` (`["Books", "Dark chocolate"]` → `"Books, Dark chocolate"`), and converts empty arrays (`[]`) to `null`.
- Both `recipientName` and normalized `recipientWishlist` are denormalized onto `ASSIGN#GIVER#<giverId>` alongside `status: "ACTIVE"` during `commitDraw` and `commitRepair`.
- **Freshness caveat / incompatibility:** Person 1's `saveWishlist` (`backend/src/modules/rooms/dynamoRepository.ts`) updates `MEMBER#<userId>.wishlist` after join without bumping `META.version` and without updating denormalized `ASSIGN#GIVER#` items. Meanwhile, Person 3's fallback (`backend/src/modules/composer/awsAdapters.ts`) only reads `MEMBER#` when `recipientName` is absent and expects `wishlist: string | null` (not `string[]`). Denormalizing `recipientName` and normalized `recipientWishlist` onto `ASSIGN#GIVER#` prevents Person 3 from hitting `string[]`; if post-draw wishlist edits should appear in `getActiveAssignment`, Person 3's adapter should normalize `string[]` or Person 1 should lock `saveWishlist` outside `LOBBY`.
- **Person 3 `lambdaRouter.ts` note:** Person 3's `composer/lambdaRouter.ts` defaults `TABLE_NAME` to `'MemoryExchangeTable'` and allows `allowDevUserHeader`; matching deliberately rejects missing `TABLE_NAME` (`500`) and rejects unauthenticated requests (`401`).

## 8. Transaction Conditions & Concurrency Safeguards

Every `TransactWriteCommand` enforces unique `(PK, SK)` keys via `assertValidTransactionItems()` and stays well within DynamoDB's 100-item transaction limit:
- **`saveExclusionsConditional`:** Combined `Update` on `META` (`#phase = :lobby AND #version = :expectedVersion`), `ConditionCheck` on giver + target `MEMBER#` (`#status = :active`), and `Put` or `Delete` on `EXCL#<giverId>`. Max **14 actions** (`n = 12`).
- **`commitDraw`:** `Update` on `META`, `n` `ConditionCheck`s on `MEMBER#`, `n` `ConditionCheck`s on `EXCL#`, `n` `Put`s on `ASSIGN#GIVER#` (`attribute_not_exists(PK)`), `n` `Put`s on `ASSIGN#RECIPIENT#` (`attribute_not_exists(PK)`). Max **49 actions** (`n = 12`).
- **`commitRepair`:** `Update` on `META` (`memberCount - 1`), partial `Update` on dropped `MEMBER#`, `n - 1` `ConditionCheck`s on survivor `MEMBER#`, `n` `ConditionCheck`s on `EXCL#`, `n` `ConditionCheck`s on `CARD#` (`attribute_not_exists(PK)` if absent, else `#status` + `#version`), `1` `Delete` + `n - 1` (`Put` or `ConditionCheck`) on `ASSIGN#GIVER#`, `1` `Delete` + `n - 1` (`Put` or `ConditionCheck`) on `ASSIGN#RECIPIENT#`. Max **61 actions** (`n = 12`, vs 100 limit).
- **Safe error classification:** Only `ConditionalCheckFailedException` and `TransactionCanceledException` whose non-`None` reasons are strictly `ConditionalCheckFailed` / `TransactionConflict` map to `CONFLICT` (`409`). `AccessDeniedException`, throttling, `ValidationException`, and malformed items raise `MatchingRepositoryError` without leaking pairings or PII.

## 9. AWS-Free Automated Tests

```bash
# Matching module tests (algorithms, service, handlers, mocked DynamoDB, Lambda router)
npx vitest run backend/src/modules/matching

# Entire project suite (rooms + composer + matching)
npm test

# TypeScript compilation & Vite production build
npm run build
```

*(Mocked DynamoDB tests verify generated commands, keys, projections, conditions, and error handling without AWS credentials; they do not prove live DynamoDB behavior.)*

## 10. Live AWS Integration Test Plan (Execute Only Against Authorized Dev Environment)

Never run against a real user room and never commit credentials.

1. **Verify AWS CLI identity:** `aws sts get-caller-identity`
2. **Confirm region:** `aws configure get region` (expect `ap-south-1`)
3. **Describe table:** `aws dynamodb describe-table --table-name MemoryExchangeTable --region ap-south-1` (confirm `PK` and `SK` strings, `ACTIVE` status)
4. **Create disposable fixture room:** Pick an isolated room ID (e.g., `ROOM#test-matching-<timestamp>`) with 4 fictional `META` + `MEMBER#` items (`wishlist: ["Coffee", "Books"]`).
5. **Save exclusions:** Invoke `PUT /rooms/{id}/me/exclusions` (or `saveExclusionsHandler` with `createDynamoMatchingRepositoryFromEnv()`) and verify `EXCL#<giverId>` item + `META.version` increment.
6. **Execute draw:** Invoke `POST /rooms/{id}/draw` as host; inspect `ROOM#<id>` items via `aws dynamodb query` to confirm `META.phase === "DRAWN"`, 4 `ASSIGN#GIVER#` items (`status: "ACTIVE"`, normalized `recipientWishlist`), and 4 matching `ASSIGN#RECIPIENT#` items.
7. **Verify personal & composer lookups:** Call `GET /rooms/{id}/me/draw` and Person 3's `createDynamoComposerRepository(...).getActiveAssignment(...)`.
8. **Test sealed protection:** Put a `CARD#<assignmentId>` (`status: "SEALED", version: 1`) for one pair and verify dropping its recipient returns `409 SEALED_CONSENT_REQUIRED` with zero DynamoDB mutations.
9. **Execute feasible dropout repair:** Drop an unsealed target via `POST /rooms/{id}/repair`; confirm `META.memberCount` decremented, dropped `MEMBER#` marked `DROPPED`, unaffected `assignmentId` preserved, disrupted giver assigned new `assignmentId`, and existing `CARD#` untouched.
10. **Verify concurrency rejection:** Re-submit repair with stale `expectedVersion` and verify `409 VERSION_CONFLICT` with zero writes.
11. **Clean up only the disposable test room:** Query all `SK`s under `PK = ROOM#test-matching-<timestamp>` and batch-delete only those items.
