# Rooms backend (Person 1)

This folder contains backend code only. It is intended for the shared CoatLoop project; no frontend files or existing shared entry points are replaced. It was checked with repository main at commit 800ac1a. The original Task 1 also lists screens, which the team plans to build together later.

## Scope and limitations

- TypeScript handlers cover creating rooms, joining, room status, own wishlist and host-only lobby removal. The caller ID comes from verified JWT claims, never a request body.
- The DynamoDB adapter uses transactions for creation, join, and lobby removal; the cap is 12 active members. It stores room data with `PK=ROOM#<id>` and `SK=META` or `SK=MEMBER#<id>`. It uses a lookup record `PK=INVITE#<code>, SK=LOOKUP` in the same table.
- The Lambda adapter expects API Gateway HTTP API payload v2 and a Cognito JWT authorizer at `requestContext.authorizer.jwt.claims.sub`. It is not a complete authentication setup: Cognito, API Gateway, authorization rules, Lambda deployment, IAM and the DynamoDB table must be configured by the team. Ensure users cannot directly invoke the Lambda with fabricated events.
- API routes, table name, version semantics and the invite lookup need agreement with the team. `TABLE_NAME` must be set. The Lambda requires GetItem, Query, PutItem, UpdateItem and TransactWriteItems permissions on the table.
- Person 2's published code currently contains a matching algorithm, not its API or DynamoDB implementation. Their draw/repair should atomically check room phase and version, and maintain memberCount. The 12-member cap and phase changes must be shared.
- `GET /rooms/{id}/status` returns `{room, me, members, progress, serverTime}`. Only `me.wishlist` contains a wishlist; other member entries contain only ID, display name and status. Only the host gets the invite code during the lobby. Progress assumes active assignment records have assignmentId and must be checked against the future matching and reveal implementations.
- The room module stores wishlists as `string[]`; Person 3's current `ActiveAssignment.recipientWishlist` type is `string | null`. Agree on a conversion or update the contract when integrating; do not send everyone else's wishlists to the browser.
- Pre-draw dropout is handled here; post-draw dropout repair and sealed-card consent belong to Person 2's future repair flow. Removed members cannot rejoin with the same account in the current implementation.
- AWS resources have not been deployed or tested live. The DynamoDB operations and external API integration need a live integration test once the team stack exists.

## Routes for the shared API owner

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/rooms` | Create room and host membership. |
| POST | `/join` | Join using an invite. |
| GET | `/rooms/{id}/status` | Status, public members, caller's wishlist and aggregate progress. |
| PUT | `/rooms/{id}/me/wishlist` | Save the caller's own wishlist. |
| POST | `/rooms/{id}/members/{memberId}/drop` | Host removes a member before the draw. |

The handler is `backend/src/modules/rooms/lambda.ts` → `handler`; alternative shared routers can call the exports in `handlers.ts` with an authenticated userId and a `RoomsRepository`. Attach a JWT authorizer to every route. Restrict the CORS origins for the deployed frontend; add an Authorization header and Content-Type.

Create request body: `{ "roomName": "Friends", "displayName": "Riya", "budget": 0, "revealAt": "2026-12-25T12:00:00.000Z", "inviteExpiresAt": "2026-12-24T12:00:00.000Z", "wishlist": [] }`. Dates must be future UTC ISO timestamps and invite expiry must be no later than reveal.
Join body: `{ "code": "invite-code", "displayName": "Riya", "wishlist": [] }`.
Wishlist body: `{ "wishlist": ["Chocolate", "A note"] }`.

## Dependencies and tests

Run `npm install @aws-sdk/client-dynamodb@^3.1194.0 @aws-sdk/lib-dynamodb@^3.1194.0` from the project root. This changes the existing package files. Run `npm test` and `npm run build`. Rooms unit tests use a fake in-memory repository; they do not test real AWS.
