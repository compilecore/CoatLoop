# Shared Lambda for rooms, matching and composer

Build from the repository root with `npm ci`, `npm test`, `npm run build` and `npm run build:lambda`.
Package only `lambda-dist/index.mjs` at the ZIP root. Use the Node 22 runtime,
handler `index.handler` and the AWS SDK v3 provided by the runtime.
Never upload an old rooms-only or composer-only ZIP to the shared function.

Use API Gateway HTTP API payload v2. Attach the Cognito JWT authorizer to
every route. The router expects verified claims in requestContext.authorizer.jwt.claims.sub.
Restrict direct invocation. Disable dev identity headers. Keep the existing
room and composer routes and add these methods to the same integration.

- PUT /rooms/{id}/me/exclusions
- POST /rooms/{id}/draw
- GET /rooms/{id}/me/draw
- POST /rooms/{id}/repair

Reveal remains unmounted. Preserve TABLE_NAME and MEDIA_BUCKET_NAME and
the existing logging settings. Scope DynamoDB GetItem, Query, PutItem, UpdateItem,
DeleteItem and ConditionCheckItem to the shared table. Preserve S3 GetObject and
PutObject on the media objects. Consult each module's integration guide.

Before rollout, check a disposable room with separate users. Verify missing JWT
rejection, room status, host draw, private recipient, draft retrieval and repair.
Unit tests do not establish live AWS access or permissions.
