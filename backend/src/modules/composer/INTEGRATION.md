# Task 3 (Person 3) — AWS & Team Integration Guide

## 1. Local preview (zero AWS needed)
```bash
npm install
npm run dev      # Opens Gift Editor in localStorage mock mode
npm test         # Runs Vitest checks for all completion criteria
npm run build    # Verifies TypeScript + production bundle
```

In mock mode (`USE_MOCK = true` in `src/features/composer/composerApi.ts`):
- Drafts persist in `localStorage` so refreshing restores your draft.
- Naming any photo with `fail` (e.g. `fail.jpg`) simulates an upload failure so you can verify **Retry** and **Remove** preserve your letter text.

## 2. Connecting to the team's real AWS backend
1. Add this private S3 bucket resource to your shared SAM `template.yaml`:
   ```yaml
   KeepsakeMediaBucket:
     Type: AWS::S3::Bucket
     Properties:
       PublicAccessBlockConfiguration:
         BlockPublicAcls: true
         BlockPublicPolicy: true
         IgnorePublicAcls: true
         RestrictPublicBuckets: true
       BucketEncryption:
         ServerSideEncryptionConfiguration:
           - ServerSideEncryptionByDefault:
               SSEAlgorithm: AES256
       CorsConfiguration:
         CorsRules:
           - AllowedOrigins:
               - http://localhost:5173
               - https://YOUR_AMPLIFY_DOMAIN
             AllowedMethods: [PUT, GET]
             AllowedHeaders: ["*"]
             MaxAge: 300
   ```
2. Grant the Lambda execution role only:
   - `s3:PutObject`, `s3:HeadObject`, `s3:GetObject` on `!Sub "${KeepsakeMediaBucket.Arn}/*"`
   - `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:UpdateItem` on your shared `MemoryExchangeTable`.
3. Implement the two small interfaces in `backend/src/modules/composer/types.ts`:
   - `ComposerRepository` (DynamoDB `PK = ROOM#<roomId>`, `SK = CARD#<assignmentId>`, using `ConditionExpression` on `version` and `status`).
   - `MediaStorage` (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` for `PutObject`, `HeadObject`, and optional preview `GetObject`).
4. In `src/features/composer/composerApi.ts`:
   - Set `USE_MOCK = false`.
   - Set `VITE_API_BASE_URL` in `.env` to your API Gateway URL.
   - Call `setAuthTokenProvider(() => getCognitoJwt())` once Person 1's sign-in is ready.

## 3. Contracts with teammates
- **From Person 2 (`matching`):** `ASSIGN#GIVER#<userId>` returns `{ assignmentId, giverId, recipientId, recipientName, recipientWishlist }`.
- **To Person 4 (`reveal`):** Sealed records at `PK = ROOM#<roomId>`, `SK = CARD#<assignmentId>` contain `{ title, letter, photoKey, photoMime, audioKey, audioMime, status: "SEALED", sealedAt, version }`.
