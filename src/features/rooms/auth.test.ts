import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const session = { isValid: () => true, getIdToken: () => ({ payload: { sub: 'verified-user', email: 'friend@example.com', name: 'Friend' }, getJwtToken: () => 'id-token' }) };
  return { session, signedIn: false, registered: vi.fn(), confirmed: vi.fn(), signedOut: vi.fn(), poolConfig: vi.fn() };
});
vi.mock('amazon-cognito-identity-js', () => ({
  CognitoUserPool: class {
    constructor(config: unknown) { mocks.poolConfig(config); }
    getCurrentUser() { return mocks.signedIn ? { getSession: (callback: (e: null, value: unknown) => void) => callback(null, mocks.session), getUsername: () => 'friend@example.com', signOut: mocks.signedOut } : null; }
    signUp(email: string, _password: string, attributes: unknown, _validation: unknown, callback: (e: null) => void) { mocks.registered(email, attributes); callback(null); }
  },
  CognitoUser: class {
    constructor(_config: unknown) {}
    authenticateUser(_details: unknown, callbacks: { onSuccess: (session: unknown) => void }) { mocks.signedIn = true; callbacks.onSuccess(mocks.session); }
    confirmRegistration(code: string, _force: boolean, callback: (e: null) => void) { mocks.confirmed(code); callback(null); }
    resendConfirmationCode(callback: (e: null) => void) { callback(null); }
  },
  CognitoUserAttribute: class { constructor(public config: unknown) {} },
  AuthenticationDetails: class { constructor(public config: unknown) {} },
}));
import { confirmSignUp, currentUser, getCognitoJwt, signIn, signOut, signUp } from './auth';

beforeEach(() => { vi.stubEnv('VITE_COGNITO_USER_POOL_ID', 'ap-south-1_pool'); vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'public-client'); mocks.signedIn = false; });
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe('Cognito sign-in integration', () => {
  it('registers and confirms with the configured public client', async () => {
    await signUp(' friend@example.com ', 'Password!123', ' Friend '); await confirmSignUp('friend@example.com', ' 123456 ');
    expect(mocks.registered).toHaveBeenCalledWith('friend@example.com', expect.arrayContaining([expect.objectContaining({ config: { Name: 'name', Value: 'Friend' } })]));
    expect(mocks.confirmed).toHaveBeenCalledWith('123456'); expect(mocks.poolConfig).toHaveBeenCalledWith({ UserPoolId: 'ap-south-1_pool', ClientId: 'public-client' });
  });
  it('returns a Cognito identity and supplies the ID token to the shared API provider', async () => {
    expect(await currentUser()).toBeNull(); expect(await getCognitoJwt()).toBeNull();
    expect(await signIn('friend@example.com', 'Password!123')).toEqual({ userId: 'verified-user', email: 'friend@example.com', displayName: 'Friend' });
    expect(await getCognitoJwt()).toBe('id-token'); expect(await currentUser()).toMatchObject({ userId: 'verified-user' });
    signOut(); expect(mocks.signedOut).toHaveBeenCalledOnce();
  });
  it('explains missing config instead of contacting a placeholder pool', async () => {
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', ''); await expect(currentUser()).rejects.toThrow('Cognito is not configured');
  });
});
