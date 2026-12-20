import { useEffect, useState } from 'react';
import { RecipientCard } from './components/RecipientCard';
import { matchingApi, type Status } from './matchingApi';

type Api = ReturnType<typeof matchingApi>;
const button = 'rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const describe = (error: unknown) => error instanceof Error ? error.message : 'Unable to reach the room.';

export function LiveMatchingPage({ api, open }: { api: Api; open: (id: string) => void }) {
  const [data, setData] = useState<Status>();
  const [assignment, setAssignment] = useState<Awaited<ReturnType<Api['mine']>> | null>(null);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [drop, setDrop] = useState('');
  const reload = () => refresh(n => n + 1);

  useEffect(() => {
    let current = true;
    setBusy(true);
    setData(undefined);
    setAssignment(null);
    setError('');
    setDrop('');
    async function load() {
      const status = await api.status();
      const draw = status.room.phase === 'DRAWN' ? await api.mine() : null;
      if (current) { setData(status); setAssignment(draw); }
    }
    void load().catch(e => { if (current) setError(describe(e)); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [api, revision]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try { await action(); }
    catch (e) { setError(describe(e)); }
    finally { setBusy(false); }
  }

  const host = data && data.room.hostId === data.me.userId;
  const eligible = data?.members.filter(m => m.status === 'ACTIVE' && m.userId !== data.me.userId) ?? [];
  const target = eligible.find(m => m.userId === drop);
  return <section className="mx-auto max-w-2xl space-y-5 text-ink">
    <header className="flex items-center justify-between gap-2">
      <h1 className="font-serif text-3xl font-semibold">{data?.room.roomName ?? 'Memory Exchange'}</h1>
      <button type="button" className="underline" disabled={busy} onClick={reload}>Refresh room</button>
    </header>
    {busy && <p role="status">Checking the room…</p>}
    {error && (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-berry/25 bg-berry/5 px-4 py-3 text-sm text-berry">
        <span>{error}</span>
        <button type="button" className="font-medium underline" disabled={busy} onClick={reload}>
          Refresh Room
        </button>
      </div>
    )}
    {notice && <p role="status">{notice}</p>}
    {data?.room.phase === 'LOBBY' && (
      <div className="rounded-3xl border border-line bg-paper p-6 space-y-4">
        <p className="text-sm leading-relaxed text-ink">
          Everyone&apos;s name goes into the same hat. Complete your wishlist before the draw begins.
        </p>
        {host ? (
          <button
            type="button"
            disabled={busy || !eligible.length}
            className={button}
            onClick={() => {
              if (window.confirm('Close sign-ups and draw names for this room?')) {
                void run(async () => { await api.draw(); reload(); });
              }
            }}
          >
            {busy ? 'Drawing names…' : 'Start draw'}
          </button>
        ) : (
          <p className="text-sm text-muted">
            Once everyone has submitted their wishlist, your host can draw names.
          </p>
        )}
      </div>
    )}
    {data?.room.phase === 'DRAWN' && <>
      <RecipientCard assignment={assignment} onCreateKeepsake={id => void run(async () => {
        const latest = await api.mine();
        if (latest.assignmentId !== id) {
          setAssignment(latest);
          setNotice('Your match changed. Review your new recipient before opening the editor.');
        } else open(id);
      })} />
      {host && <section className="rounded-3xl border border-line bg-paper p-6 space-y-4">
        <h2 className="font-serif text-xl">Someone dropped out?</h2>
        <select className="w-full border border-line rounded-xl p-3" aria-label="Participant leaving" disabled={busy}
          value={drop} onChange={e => setDrop(e.target.value)}>
          <option value="">Choose a participant</option>
          {eligible.map(m => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
        </select>
        <button type="button" className={button} disabled={busy || !target || eligible.length < 2} onClick={() => {
          if (target && window.confirm('Remove ' + target.displayName + ' and repair assignments?'))
            void run(async () => {
              const result = await api.repair(target.userId, data.room.version);
              setNotice('Assignments preserved: ' + result.preservedCount + '. Changed: ' + result.changedCount + '.');
              reload();
            });
        }}>Repair assignments</button>
      </section>}
    </>}
    {data?.room.phase === 'REVEALED' && <p>The exchange has opened. Assignments are locked.</p>}
  </section>;
}
