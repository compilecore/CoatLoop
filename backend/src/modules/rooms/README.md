# Rooms backend (Person 1)

This module contains the rooms backend. The wishlist editor lives in `src/features/rooms/`.

## Scope and limitations

- TypeScript handlers cover creating rooms, joining, room status, own wishlist and host-only lobby removal. The caller ID comes from verified JWT claims, never a request body.
- The DynamoDB adapter uses transactions for creation, join, wishlist changes, and lobby removal; the cap is 12 active members. It stores room data with `PK=ROOM#<id>` and `SK=META` or `SK=MEMBER#<id>`. It uses a lookup record `PK=INVITE#<code>, SK=LOOKUP` in the same table.
- The Lambda adapter expects API Gateway HTTP API payload v2 and a Cognito JWT authorizer at `requestContext.authorizer.jwt.claims.sub`. It is not a complete authentication setup: Cognito, API Gateway, authorization rules, Lambda deployment, IAM and the DynamoDB table must be configured by the team. Ensure users cannot directly invoke the Lambda with fabricated events.
- `TABLE_NAME` must be set. The rooms functions require DynamoDB IAM actions `GetItem`, `Query`, `PutItem` and `UpdateItem` on the table. DynamoDB authorizes each action inside a transaction individually; there is no separate `dynamodb:TransactWriteItems` IAM action. The shared Lambda also requires its other modules' permissions.
- `GET /rooms/{id}/status` returns `{room, me, members, progress, serverTime}`. Each member entry contains ID, display name, status and `wishlistReady`, never wishlist content. The caller receives only their own wishlist in `me.wishlist` to edit. Only the host receives the invite code during the lobby.
- Wishlists may only be saved in `LOBBY`. Saving the member item and incrementing `META.version` happen in the same transaction; a draw that read an older version must fail its conditional commit. A conflict returns 409; a non-member returns 403.
- `wishlistReady` is true only when the stored wishlist has at least one non-blank item. Empty or missing wishlists are not ready; legacy non-blank strings count as ready, consistent with matching's `normalizeWishlist`. Creation/join without a wishlist remains allowed. Matching's draw validation must use the same rule for each **active** member.
- The room module stores wishlists as `string[]`. Matching normalizes arrays to `string | null` at its boundary. The composer integration must also convert the array when retrieving a recipient's wishlist; never expose other members' wishlist content in the room status.
- Pre-draw dropout is handled here; post-draw dropout repair and sealed-card consent belong to Person 2's future repair flow. Removed members cannot rejoin with the same account in the current implementation.
- The changes in this branch have not been deployed or tested against the team's live AWS resources. The DynamoDB operations, Cognito login, deployed routes and external API integration need a live integration test.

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

The live room lobby includes the wishlist panel for every active member, including the host. The frontend uses Cognito's public app client for email/password sign-up, email-code verification and sign-in, and supplies the ID token through the existing `getSessionToken()` provider. Invite URLs (`/join?code=...`) remain intact through sign-in. A user's last opened room ID is saved separately for that user in the browser; backend membership checks still apply.

For local live testing, copy `frontend.env.example` to `.env.local`, set `VITE_USE_MOCK=false`, the API base URL and the team's Cognito pool/client IDs, then restart Vite. These browser-visible settings must not contain AWS access keys or client secrets. The Cognito app client must be public (no secret), support SRP and permit reading/writing the name attribute. CORS must allow the frontend origin and `Authorization` / `Content-Type`; all protected API routes need the JWT authorizer and a deployed shared Lambda. Hosting must rewrite `/join` to the SPA entry point. The default mock preview still uses the existing mock matching/composer screens.

The matching module owns the authoritative draw operation and rejects a draw while any active member's wishlist is not ready. It checks the room version and member wishlists again when committing, so a simultaneous edit causes a conflict instead of a stale draw. This frontend and status flag do not enforce that rule on the server. The reveal screen has separate integration requirements, including the current room ID and Cognito token; it should be verified with the reveal owner.

## Dependencies and tests

Run `npm install @aws-sdk/client-dynamodb@^3.1194.0 @aws-sdk/lib-dynamodb@^3.1194.0` from the project root. This changes the existing package files. Run `npm test` and `npm run build`. Rooms unit tests use a fake in-memory repository; they do not test real AWS.
