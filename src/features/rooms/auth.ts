import { AuthenticationDetails, CognitoUser, CognitoUserAttribute, CognitoUserPool, type CognitoUserSession } from 'amazon-cognito-identity-js';

export interface SignedInUser { userId: string; email: string; displayName: string }

function pool(): CognitoUserPool {
  const UserPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID?.trim();
  const ClientId = import.meta.env.VITE_COGNITO_CLIENT_ID?.trim();
  if (!UserPoolId || !ClientId) throw new Error('Cognito is not configured. Add the user pool and app client IDs to .env.local.');
  return new CognitoUserPool({ UserPoolId, ClientId });
}
function cognito(email: string): CognitoUser { return new CognitoUser({ Username: email.trim(), Pool: pool() }); }
function sessionFor(user: CognitoUser): Promise<CognitoUserSession> {
  return new Promise((resolve, reject) => user.getSession((error: Error | null, session: CognitoUserSession | null) => {
    if (error || !session || !session.isValid()) reject(error ?? new Error('Your session has expired. Please sign in again.'));
    else resolve(session);
  }));
}
function identity(session: CognitoUserSession, fallback: string): SignedInUser {
  const claims = session.getIdToken().payload as Record<string, unknown>;
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('Unable to read the signed-in user.');
  const email = typeof claims.email === 'string' ? claims.email : fallback;
  return { userId: claims.sub, email, displayName: typeof claims.name === 'string' && claims.name.trim() ? claims.name : email.split('@')[0] };
}

export async function signUp(email: string, password: string, displayName: string): Promise<void> {
  await new Promise<void>((resolve, reject) => pool().signUp(email.trim(), password,
    [new CognitoUserAttribute({ Name: 'name', Value: displayName.trim() })], [], error => error ? reject(error) : resolve()));
}
export async function confirmSignUp(email: string, code: string): Promise<void> {
  await new Promise<void>((resolve, reject) => cognito(email).confirmRegistration(code.trim(), false, error => error ? reject(error) : resolve()));
}
export async function resendConfirmation(email: string): Promise<void> {
  await new Promise<void>((resolve, reject) => cognito(email).resendConfirmationCode(error => error ? reject(error) : resolve()));
}
export async function signIn(email: string, password: string): Promise<SignedInUser> {
  const user = cognito(email);
  const session = await new Promise<CognitoUserSession>((resolve, reject) => {
    user.authenticateUser(new AuthenticationDetails({ Username: email.trim(), Password: password }), {
      onSuccess: resolve, onFailure: reject,
      newPasswordRequired: () => reject(new Error('This account needs a new password. Contact your administrator.')),
      mfaRequired: () => reject(new Error('This account requires multi-factor authentication, which is not configured in this app yet.')),
      totpRequired: () => reject(new Error('This account requires multi-factor authentication, which is not configured in this app yet.')),
      customChallenge: () => reject(new Error('This sign-in challenge is not supported yet.')),
    });
  });
  return identity(session, email.trim());
}
export async function currentUser(): Promise<SignedInUser | null> {
  const user = pool().getCurrentUser();
  if (!user) return null;
  try { return identity(await sessionFor(user), user.getUsername()); }
  catch { return null; }
}
/** API Gateway verifies the ID token; never use a browser-supplied user ID for authorization. */
export async function getCognitoJwt(): Promise<string | null> {
  const user = pool().getCurrentUser();
  if (!user) return null;
  try { return (await sessionFor(user)).getIdToken().getJwtToken(); }
  catch { return null; }
}
export function signOut(): void { pool().getCurrentUser()?.signOut(); }
