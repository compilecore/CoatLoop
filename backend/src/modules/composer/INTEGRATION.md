# Task 3 (Person 3) — AWS & Team Integration Guide

## Live AWS Resources (created)
- **Region:** `ap-south-1` (Mumbai)
- **Private S3 bucket:** `memory-exchange-media-2026-p3` (Block Public Access: ON, SSE-S3 encryption: ON, CORS configured for `localhost:5173` / `4173` — add your Amplify URL here once deployed)
- **Shared DynamoDB table name:** `MemoryExchangeTable` (`PK` string partition key, `SK` string sort key)

## Environment variables for the Lambda function
```text
TABLE_NAME=MemoryExchangeTable
MEDIA_BUCKET_NAME=memory-exchange-media-2026-p3
```

## IAM permissions needed by the Lambda execution role
- `s3:PutObject`, `s3:HeadObject`, `s3:GetObject` on `arn:aws:s3:::memory-exchange-media-2026-p3/*`
- `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:UpdateItem` on `MemoryExchangeTable`

## Plugging into the shared Lambda
Call `handleComposerEvent(event)` from `backend/src/modules/composer/lambdaRouter.ts`.
It handles all 4 routes and returns `null` for non-composer paths:
- `GET  /rooms/{id}/me/draft`
- `PUT  /rooms/{id}/me/draft`
- `POST /rooms/{id}/me/upload`
- `POST /rooms/{id}/me/seal`

## Switching the frontend off mock mode
In `src/features/composer/composerApi.ts`:
1. Set `USE_MOCK = false`.
2. Add `VITE_API_BASE_URL=https://<your-api-id>.execute-api.ap-south-1.amazonaws.com` in `.env`.
3. Call `setAuthTokenProvider(() => getCognitoJwt())` once Person 1's sign-in is wired up.

## Contracts with teammates
- **From Person 2 (`matching`):** `PK = ROOM#<roomId>`, `SK = ASSIGN#GIVER#<userId>` with `{ assignmentId, giverId, recipientId, recipientName?, recipientWishlist?, status: "ACTIVE" }`.
- **To Person 4 (`reveal`):** `PK = ROOM#<roomId>`, `SK = CARD#<assignmentId>` with `{ title, letter, photoKey, photoMime, audioKey, audioMime, status: "SEALED", sealedAt, version }`.

## SAM S3 snippet (for `template.yaml` reference)
```yaml
KeepsakeMediaBucket:
  Type: AWS::S3::Bucket
  Properties:
    BucketName: memory-exchange-media-2026-p3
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
            - http://localhost:4173
            - https://YOUR_AMPLIFY_DOMAIN
          AllowedMethods: [PUT, GET]
          AllowedHeaders: ["*"]
          MaxAge: 300
```
