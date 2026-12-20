import { handleComposerEvent, type HttpApiEvent, type HttpApiResponse } from '../modules/composer/lambdaRouter';
import { handleMatchingEvent } from '../modules/matching/lambdaRouter';
import { handler as handleRoomsEvent } from '../modules/rooms/lambda';

/** API Gateway HTTP API payload v2, with a JWT authorizer on every route.
 * Do not grant untrusted callers permission to invoke the function directly.
 * Unrecognized routes fall through to 404.
 */
export async function handler(event: HttpApiEvent): Promise<HttpApiResponse> {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  const json = (statusCode: number, message: string): HttpApiResponse => ({
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ message }),
  });
  if (typeof sub !== 'string' || !sub) return json(401, 'Sign in required.');

  const method = (event.requestContext?.http?.method ?? '').toUpperCase();
  const path = event.rawPath ?? event.requestContext?.http?.path ?? '';
  // Match a room path before calling its handler: it returns a response for every path.
  const isRoomsPath =
    (method === 'POST' && (path === '/rooms' || path === '/join')) ||
    (method === 'GET' && /^\/rooms\/[^/]+\/status$/.test(path)) ||
    (method === 'PUT' && /^\/rooms\/[^/]+\/me\/wishlist$/.test(path)) ||
    (method === 'POST' && /^\/rooms\/[^/]+\/members\/[^/]+\/drop$/.test(path));
  try {
    if (isRoomsPath) return await handleRoomsEvent(event);
    const matching = await handleMatchingEvent(event);
    if (matching) return matching;
    // Never pass allowDevUserHeader; trusted identity must come from the JWT authorizer.
    const composer = await handleComposerEvent(event);
    return composer ?? json(404, 'Route not found.');
  } catch {
    // Do not log request bodies, identities, card text, wishlists or object URLs.
    return json(500, 'Something went wrong. Please try again.');
  }
}
