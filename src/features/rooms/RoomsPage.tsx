import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { SignedInUser } from './auth';
import { roomsApi, type RoomStatus } from './roomsApi';
import { WishlistPanel } from './WishlistPanel';

const field = 'w-full rounded-xl border border-line bg-white px-4 py-3 text-ink outline-none focus:border-pine';
const button = 'rounded-xl bg-pine px-5 py-3 font-semibold text-white disabled:opacity-50';
const smallButton = 'rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-pine disabled:opacity-50';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const words = (s: string) => s.split('\n').map(item => item.trim()).filter(Boolean);
function showRoom(roomId: string) { window.location.assign(`/?roomId=${encodeURIComponent(roomId)}`); }
function rememberRoom(userId: string, roomId: string) {
  try { localStorage.setItem(`memory-exchange:last-room:${userId}`, roomId); } catch { /* The invite link still works if storage is unavailable. */ }
}
function lastRoom(userId: string): string {
  try { return localStorage.getItem(`memory-exchange:last-room:${userId}`) ?? ''; } catch { return ''; }
}
function Panel({ children }: { children: React.ReactNode }) { return <section className="rounded-3xl border border-line bg-paper p-6 shadow-sm sm:p-8">{children}</section>; }
function Label({ title, children }: { title: string; children: React.ReactNode }) { return <label className="block text-sm font-semibold"><span className="mb-1.5 block">{title}</span>{children}</label>; }

export function CreateRoomPage({ user, onEnterRoom = showRoom }: { user: SignedInUser; onEnterRoom?: (roomId: string) => void }) {
  const [roomName, setRoomName] = useState(''), [displayName, setDisplayName] = useState(user.displayName), [budget, setBudget] = useState('0');
  const [revealAt, setRevealAt] = useState(''), [inviteExpiresAt, setInviteExpiresAt] = useState(''), [wish, setWish] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (!roomName.trim() || !displayName.trim()) throw new Error('Please enter a room name and display name.');
      const reveal = new Date(revealAt), expiry = new Date(inviteExpiresAt), wishes = words(wish);
      if (!Number.isFinite(reveal.getTime()) || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() || reveal.getTime() <= Date.now() || expiry > reveal) throw new Error('Choose future dates. The invite must expire by the reveal.');
      if (wishes.length > 20 || wishes.some(item => item.length > 200)) throw new Error('Use at most 20 wishlist items of up to 200 characters each.');
      const result = await roomsApi.create({ roomName: roomName.trim(), displayName: displayName.trim(), budget: Number(budget), revealAt: reveal.toISOString(), inviteExpiresAt: expiry.toISOString(), wishlist: wishes });
      rememberRoom(user.userId, result.roomId);
      onEnterRoom(result.roomId);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return <Panel><p className="text-sm font-semibold uppercase tracking-widest text-berry">Gather your people</p><h1 className="mt-2 font-serif text-4xl">Create a room</h1><p className="mt-2 text-sm text-muted">Make a little space for your Secret Santa exchange.</p>
    {lastRoom(user.userId) && <button type="button" className={`${smallButton} mt-4`} onClick={() => onEnterRoom(lastRoom(user.userId))}>Open your last room</button>}
    <form onSubmit={submit} className="mt-6 space-y-4"><Label title="Room name"><input className={field} required maxLength={80} value={roomName} onChange={e => setRoomName(e.target.value)} placeholder="Christmas with friends" /></Label>
      <Label title="Your display name"><input className={field} required maxLength={60} value={displayName} onChange={e => setDisplayName(e.target.value)} /></Label>
      <Label title="Budget in ₹ (0 for digital gifts)"><input className={field} type="number" min="0" max="10000000" step="1" required value={budget} onChange={e => setBudget(e.target.value)} /></Label>
      <div className="grid gap-4 sm:grid-cols-2"><Label title="Reveal date and time"><input className={field} type="datetime-local" required value={revealAt} onChange={e => setRevealAt(e.target.value)} /></Label><Label title="Invite expires at"><input className={field} type="datetime-local" required value={inviteExpiresAt} onChange={e => setInviteExpiresAt(e.target.value)} /></Label></div>
      <p className="text-xs text-muted">Times are entered in your local time zone.</p>
      <Label title="Your wishlist (optional for now; one wish per line)"><textarea className={field} rows={3} value={wish} onChange={e => setWish(e.target.value)} placeholder="A handwritten note" /></Label>
      {error && <p role="alert" className="text-sm text-berry">{error}</p>}<button className={button} disabled={busy}>{busy ? 'Creating…' : 'Create room'}</button>
    </form></Panel>;
}

export function JoinRoomPage({ user, code, onEnterRoom = showRoom }: { user: SignedInUser; code: string; onEnterRoom?: (roomId: string) => void }) {
  const [displayName, setDisplayName] = useState(user.displayName), [wish, setWish] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try { const wishes = words(wish); if (!displayName.trim() || !code) throw new Error('This invitation or display name is missing.');
      if (wishes.length > 20 || wishes.some(item => item.length > 200)) throw new Error('Use at most 20 wishlist items of up to 200 characters each.');
      const result = await roomsApi.join({ code, displayName: displayName.trim(), wishlist: wishes }); rememberRoom(user.userId, result.roomId); onEnterRoom(result.roomId);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return <Panel><p className="text-sm font-semibold uppercase tracking-widest text-berry">You’re invited ✨</p><h1 className="mt-2 font-serif text-4xl">Join the exchange</h1>
    <form onSubmit={submit} className="mt-6 space-y-4"><Label title="Your display name"><input className={field} required maxLength={60} value={displayName} onChange={e => setDisplayName(e.target.value)} /></Label>
      <Label title="Wishlist (optional for now; one wish per line)"><textarea className={field} rows={4} value={wish} onChange={e => setWish(e.target.value)} placeholder="Chocolate&#10;A handwritten note" /></Label>
      {error && <p role="alert" className="text-sm text-berry">{error}</p>}<button disabled={busy || !code} className={button}>{busy ? 'Joining…' : 'Join room'}</button>
      {!code && <p role="alert" className="text-berry">This link is missing its invitation code.</p>}
    </form></Panel>;
}

export function RoomLobby({ roomId }: { roomId: string }) {
  const [data, setData] = useState<RoomStatus | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => setData(await roomsApi.status(roomId)), [roomId]);
  useEffect(() => { let current = true; roomsApi.status(roomId).then(status => { if (current) { setData(status); rememberRoom(status.me.userId, roomId); } }).catch(e => { if (current) setError(errorText(e)); }); return () => { current = false; }; }, [roomId]);
  async function remove(memberId: string, name: string) {
    if (!window.confirm(`Remove ${name} from the room?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await roomsApi.remove(roomId, memberId); await load(); setNotice('Member removed.'); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  if (!data) return <Panel>{error ? <p role="alert" className="text-berry">{error}</p> : <p>Loading your room…</p>}</Panel>;
  const { room, me } = data; const host = room.hostId === me.userId;
  const invite = room.inviteCode ? `${window.location.origin}/join?code=${encodeURIComponent(room.inviteCode)}` : '';
  return <div className="space-y-5"><Panel><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold uppercase tracking-widest text-berry">{room.phase === 'LOBBY' ? 'Your little circle' : 'Your exchange'}</p><h1 className="mt-2 font-serif text-4xl">{room.roomName}</h1><p className="mt-2 text-sm text-muted">₹{room.budget} budget · Reveal {new Date(room.revealAt).toLocaleString()}</p></div><button className={smallButton} disabled={busy} onClick={() => { setError(''); void load().catch(e => setError(errorText(e))); }}>Refresh room</button></div>
    {invite && <div className="mt-6 rounded-2xl bg-cream p-4"><h2 className="font-semibold">Invite your friends</h2><p className="mt-1 text-xs text-muted">Invite expires {new Date(room.inviteExpiresAt).toLocaleString()}</p><div className="mt-3 flex flex-wrap gap-2"><input className={`${field} min-w-0 flex-1 text-sm`} aria-label="Invitation link" readOnly value={invite} onFocus={e => e.currentTarget.select()} /><button className={smallButton} onClick={() => { void navigator.clipboard.writeText(invite).then(() => setNotice('Link copied!')).catch(() => setError('Copy the invite link from the box.')); }}>Copy</button></div></div>}
    <h2 className="mt-6 font-serif text-2xl">Members ({data.members.filter(m => m.status === 'ACTIVE').length}/12)</h2><ul className="mt-3 space-y-2">{data.members.filter(m => m.status === 'ACTIVE').map(m => <li key={m.userId} className="flex items-center justify-between gap-2 rounded-xl border border-line px-4 py-3"><span>{m.displayName}{m.userId === me.userId ? ' (you)' : ''}{m.userId === room.hostId ? ' · host' : ''}</span>{host && m.userId !== me.userId && room.phase === 'LOBBY' && <button className="text-sm text-berry underline" disabled={busy} onClick={() => void remove(m.userId, m.displayName)}>Remove</button>}</li>)}</ul>
    {host && room.phase === 'LOBBY' && <p className="mt-4 text-sm text-muted">When everyone is ready, open My Match to start the draw.</p>}
    {host && room.phase === 'DRAWN' && <p className="mt-4 text-sm text-muted">To handle a dropout after the draw, open My Match and use the repair flow.</p>}
    {error && <p role="alert" className="mt-4 text-berry">{error}</p>}{notice && <p role="status" className="mt-4 text-pine">{notice}</p>}</Panel>
    <WishlistPanel roomId={roomId} onSaved={() => { void load().catch(() => undefined); }} />
  </div>;
}
