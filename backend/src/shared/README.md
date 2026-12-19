# Shared Lambda entry point (rooms + composer)

Prepared against main commit 9420d8a. This is an integration candidate for the team to review. It adds a new entry point; it does not overwrite the composer or rooms source. Never upload the previous rooms-only ZIP to the shared Lambda: it contains only rooms and would replace the composer's deployed code.

`lambdaEntry.ts` routes the five rooms endpoints to the existing rooms handler and the four composer endpoints to the existing composer router. It requires an API Gateway HTTP API v2 event with JWT-authorizer claims and does not enable the composer dev user header. Attach the JWT authorizer to every route before deployment, and do not grant untrusted users direct Lambda invoke permission. This source does not itself verify a JWT. The unconfigured matching/reveal routes return 404. Their future DynamoDB adapters and API router must be integrated separately.

DynamoDB table: `TABLE_NAME=MemoryExchangeTable`; S3 bucket: `MEDIA_BUCKET_NAME=memory-exchange-media-2026-p3`. Neither value is an AWS access key. Coordinate with the function owner and preserve unrelated Lambda settings during integration. The frontend is not part of this change.

For the CURRENT rooms + composer implementation, scope Lambda's execution-role IAM policy to the correct table and bucket and use DynamoDB GetItem, Query, PutItem, UpdateItem, and S3 GetObject and PutObject. The HeadObject API is authorized by s3:GetObject, not s3:HeadObject. DynamoDB transaction permissions apply to the individual operations in the transaction, not a separate `dynamodb:TransactWriteItems` action. Matching's future implementation may also require DynamoDB DeleteItem and ConditionCheckItem, based on the actual deployed calls. Keep the role's CloudWatch logging permissions.

The list of routes in `backend/src/modules/rooms/README.md` and Person 3's composer guide must be connected to the shared function via the existing API Gateway with payload v2. Use authorizer identity source `$request.header.Authorization`, issuer from Cognito, app client as audience; attach to each route. Avoid changing existing live routing while teammates work without coordinating with them.

Once the team agrees to use this entrypoint, build it from a current checkout that includes all team's merged files. For example, from the repository root with dependencies installed:

```
npx --no-install esbuild backend/src/shared/lambdaEntry.ts --bundle --platform=node --target=node22 --format=cjs --outfile=lambda-dist/index.cjs
npm test
npm run build
```

Zip `index.cjs` at the root of the archive. The Lambda handler is `index.handler`, and the Node runtime needs to match the bundle. A unit test mocks the individual handlers and tests dispatch/authentication; it does not verify AWS permissions, routes or end-to-end behavior. Verify with a valid Cognito token and missing/invalid-token requests, and never print tokens or personal data. Confirm room status and composer drafting work, and ask Person 2 to implement and verify matching persistence before live end-to-end testing.
