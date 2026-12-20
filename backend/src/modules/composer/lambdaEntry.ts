
import {
  handleComposerEvent,
  type HttpApiEvent,
  type HttpApiResponse,
} from './lambdaRouter';

import { handleRevealEvent } from '../reveal/lambdaRouter';

export const handler = async (
  event: HttpApiEvent
): Promise<HttpApiResponse> => {
  const composerResponse = await handleComposerEvent(
    event,
    undefined,
    {
      allowDevUserHeader:
        process.env.ALLOW_DEV_USER_HEADER === 'true',
    }
  );

  if (composerResponse) return composerResponse;

  const revealResponse = await handleRevealEvent(event);

  if (revealResponse) return revealResponse;

  return {
    statusCode: 404,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Route not found.' }),
  };
};
