import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getSessionToken } from '../composer/composerApi';
import { createWishlistApi, WishlistError, type WishlistStatus } from './wishlistApi';

const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please retry.';
function toLines(value: WishlistStatus['me']['wishlist']): string {
  return Array.isArray(value) ? value.join('\n') : typeof value === 'string' ? value : '';
}

/** A personal wishlist editor shared by all members, including the host. */
export function WishlistPanel({ roomId, onSaved }: { roomId: string; onSaved?: () => void }) {
  const api = useMemo(() => createWishlistApi(import.meta.env.VITE_API_BASE_URL ?? '', roomId, getSessionToken), [roomId]);
  const [status, setStatus] = useState<WishlistStatus | null>(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async (setEditor: boolean) => {
    const next = await api.status();
    setStatus(next);
    if (setEditor) setText(toLines(next.me.wishlist));
  }, [api]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api.status().then(next => { if (active) { setStatus(next); setText(toLines(next.me.wishlist)); } })
      .catch(err => { if (active) setError(errorText(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const items = text.split('\n').map(line => line.trim()).filter(Boolean);
    if (items.length > 20 || items.some(item => item.length > 200)) {
      setError('Please enter up to 20 items, each no longer than 200 characters.'); return;
    }
    setSaving(true); setError(''); setMessage('');
    try {
      await api.save(items);
      setText(items.join('\n'));
      setMessage(items.length ? 'Wishlist saved! You’re ready for the draw.' : 'Wishlist cleared. Add at least one item to be ready.');
      onSaved?.();
      try { await load(false); } catch { setMessage('Wishlist saved. Refresh the room to see everyone’s latest status.'); }
    } catch (err) {
      setError(errorText(err));
      if (err instanceof WishlistError && err.status === 409) {
        // Re-check the phase without discarding unsaved text if the host drew meanwhile.
        await load(false).catch(() => undefined);
      }
    }
    finally { setSaving(false); }
  }

  const editable = status?.room.phase === 'LOBBY';
  return <section className="mx-auto mb-5 max-w-2xl rounded-3xl border border-line bg-paper p-6 text-ink shadow-sm" aria-labelledby="wishlist-title">
    <h2 id="wishlist-title" className="font-serif text-2xl">Your wishlist</h2>
    <p className="mt-1 text-sm text-muted">Add at least one wish before the draw. Your wishes are private.</p>
    {loading && <p role="status" className="mt-3">Loading wishlist…</p>}
    {error && <p role="alert" className="mt-3 text-sm text-berry">{error}</p>}
    {message && <p role="status" className="mt-3 text-sm text-pine">{message}</p>}
    {status && <>
      <form onSubmit={save} className="mt-4 space-y-3">
        <label htmlFor="my-wishlist" className="block text-sm font-semibold">One wish per line</label>
        <textarea id="my-wishlist" value={text} onChange={e => setText(e.target.value)} rows={4}
          disabled={!editable || saving} className="w-full rounded-xl border border-line bg-white p-3 disabled:opacity-70"
          placeholder="A handwritten note&#10;Chocolate" />
        {editable ? <button type="submit" disabled={saving} className="rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save wishlist'}</button>
          : <p className="text-sm text-muted">The draw has started, so wishlists are now read-only.</p>}
      </form>
      <div className="mt-5 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Wishlist status</h3>
          <button type="button" disabled={saving} onClick={() => { setError(''); void load(false).catch(err => setError(errorText(err))); }} className="text-sm text-pine underline">Refresh</button></div>
        <ul className="mt-2 space-y-1 text-sm">{status.members.filter(member => member.status === 'ACTIVE').map(member => <li key={member.userId} className="flex justify-between gap-4"><span>{member.displayName}{member.userId === status.me.userId ? ' (you)' : ''}</span><span>{member.wishlistReady ? 'Ready ✓' : 'Not ready yet'}</span></li>)}</ul>
      </div>
    </>}
  </section>;
}
