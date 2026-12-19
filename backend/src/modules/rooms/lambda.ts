import { createDynamoRoomsRepository } from './dynamoRepository';
import { createRoom, dropLobbyMember, getStatus, joinRoom, saveWishlist } from './handlers';
import type { ApiResult } from './types';

/** Mount in an API Gateway HTTP API with a Cognito JWT authorizer on EVERY route. */
interface Event { requestContext?: { authorizer?: { jwt?: { claims?: { sub?: unknown } } }; http?: { method?: string; path?: string } }; rawPath?: string; body?: string | null; isBase64Encoded?: boolean }
const response = (out: ApiResult) => ({ statusCode: out.statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(out.body) });
export async function handler(event: Event) {
  const userId = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof userId !== 'string' || !userId) return response({ statusCode: 401, body: { message: 'Sign in required.' } });
  if (!process.env.TABLE_NAME) return response({ statusCode: 500, body: { message: 'Server configuration error.' } });
  const deps = { repo: createDynamoRoomsRepository(process.env.TABLE_NAME) };
  const method = event.requestContext?.http?.method ?? '';
  const path = event.rawPath ?? event.requestContext?.http?.path ?? '';
  let body: Record<string, unknown> = {};
  if (event.body) {
    try { const data: unknown = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body); if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(); body = data as Record<string, unknown>; } catch { return response({ statusCode: 400, body: { message: 'Invalid JSON body.' } }); }
  }
  try {
    if (method === 'POST' && path === '/rooms') return response(await createRoom({ userId, body }, deps));
    if (method === 'POST' && path === '/join') return response(await joinRoom({ userId, body }, deps));
    const route = /^\/rooms\/([^/]+)\/(status|me\/wishlist|members\/([^/]+)\/drop)$/.exec(path);
    if (!route) return response({ statusCode: 404, body: { message: 'Route not found.' } });
    const roomId = decodeURIComponent(route[1]);
    if (method === 'GET' && route[2] === 'status') return response(await getStatus({ roomId, userId }, deps));
    if (method === 'PUT' && route[2] === 'me/wishlist') return response(await saveWishlist({ roomId, userId, body }, deps));
    if (method === 'POST' && route[3]) return response(await dropLobbyMember({ roomId, userId, memberId: decodeURIComponent(route[3]) }, deps));
    return response({ statusCode: 404, body: { message: 'Route not found.' } });
  } catch { return response({ statusCode: 500, body: { message: 'Something went wrong. Please try again.' } }); }
}
