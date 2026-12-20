import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { confirmSignUp, currentUser, resendConfirmation, signIn, signOut, signUp, type SignedInUser } from './auth';

const field = 'w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-pine';
const primary = 'w-full rounded-xl bg-pine px-4 py-3 font-semibold text-white disabled:opacity-50';
const describe = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

function SignInScreen({ onSuccess }: { onSuccess: (user: SignedInUser) => void }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'verify'>('login');
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState(''), [code, setCode] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'signup') {
        if (!name.trim()) throw new Error('Please enter a display name.');
        await signUp(email, password, name); setMode('verify'); setNotice('Check your email for a verification code.');
      }
      else if (mode === 'verify') { await confirmSignUp(email, code); setMode('login'); setNotice('Email verified! Sign in to continue.'); }
      else onSuccess(await signIn(email, password));
    } catch (e) { setError(describe(e)); } finally { setBusy(false); }
  }
  async function resend() { setBusy(true); setError(''); try { if (!email.trim()) throw new Error('Enter your email first.'); await resendConfirmation(email); setNotice('A new verification code has been sent.'); } catch (e) { setError(describe(e)); } finally { setBusy(false); } }
  return <main className="mx-auto max-w-md px-4 py-12 text-ink"><section className="rounded-3xl border border-line bg-paper p-6 shadow-sm sm:p-8">
    <p className="text-sm font-semibold uppercase tracking-widest text-berry">Memory Exchange</p>
    <h1 className="mt-3 font-serif text-4xl">{mode === 'login' ? 'Welcome back.' : mode === 'signup' ? 'Join the circle.' : 'Check your email.'}</h1>
    <p className="mt-2 text-sm text-muted">{mode === 'verify' ? 'Enter the verification code sent to your email.' : 'A little place for thoughtful surprises.'}</p>
    <form onSubmit={submit} className="mt-6 space-y-4">
      {mode === 'signup' && <label className="block text-sm font-semibold">Display name<input className={`${field} mt-1`} required maxLength={60} value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></label>}
      <label className="block text-sm font-semibold">Email<input className={`${field} mt-1`} type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label>
      {mode !== 'verify' ? <label className="block text-sm font-semibold">Password<input className={`${field} mt-1`} type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
        : <label className="block text-sm font-semibold">Verification code<input className={`${field} mt-1`} required value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" /></label>}
      {mode === 'signup' && <p className="text-xs text-muted">Use at least 8 characters, including uppercase, lowercase, a number and a symbol.</p>}
      {error && <p role="alert" className="text-sm text-berry">{error}</p>}{notice && <p role="status" className="text-sm text-pine">{notice}</p>}
      <button className={primary} disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Verify email'}</button>
    </form>
    {mode === 'verify' && <button type="button" onClick={() => void resend()} disabled={busy} className="mt-4 text-sm text-pine underline">Resend code</button>}
    <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); setNotice(''); }} className="mt-4 block text-sm font-semibold text-pine underline">{mode === 'login' ? 'New here? Create an account' : 'Back to sign in'}</button>
    {mode === 'login' && <button type="button" onClick={() => { setMode('verify'); setError(''); setNotice('Enter your email and the code you received.'); }} className="mt-3 text-sm text-pine underline">Already have a verification code?</button>}
  </section></main>;
}

export function AuthGate({ children }: { children: (user: SignedInUser, signOutAndReset: () => void) => ReactNode }) {
  const [user, setUser] = useState<SignedInUser | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => { let active = true; currentUser().then(value => { if (active) setUser(value); }).catch(e => { if (active) setError(describe(e)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  if (loading) return <p className="p-8 text-center">Checking your account…</p>;
  if (error) return <p role="alert" className="p-8 text-center text-berry">{error}</p>;
  if (!user) return <SignInScreen onSuccess={setUser} />;
  return <>{children(user, () => { signOut(); setUser(null); })}</>;
}
