import { handleComposerEvent, type HttpApiEvent, type HttpApiResponse } from './lambdaRouter';

/**
 * AWS Lambda entrypoint for Node.js 22.x (ESM).
 * Handler setting in AWS Console: index.handler
 *
 * Env vars:
 *   TABLE_NAME             = MemoryExchangeTable
 *   MEDIA_BUCKET_NAME      = memory-exchange-media-2026-p3
 *   ALLOW_DEV_USER_HEADER  = "true" ONLY while testing before Cognito JWT authorizer is attached.
 *                            Remove or set to "false" once Cognito is connected!
 */
export const handler = async (event: HttpApiEvent): Promise<HttpApiResponse> => {
  const response = await handleComposerEvent(event, undefined, {
    allowDevUserHeader: process.env.ALLOW_DEV_USER_HEADER === 'true',
  });

  if (!response) {
    return {
      statusCode: 404,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Route not found.' }),
    };
  }

  return response;
};
