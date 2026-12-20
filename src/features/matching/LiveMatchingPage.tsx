import { useEffect, useState } from 'react';
import { RecipientCard } from './components/RecipientCard';
import { WishlistProgress } from './components/WishlistProgress';
import { matchingApi, type Status } from './matchingApi';
import {
  computeWishlistReadiness,
  evaluateDrawEligibility,
  formatRevealDate,
  formatRoomBudget,
  isOwnWishlistReady,
  resolveKeepsakeOpen,
} from './matchingHelpers';

type Api = ReturnType<typeof matchingApi>;
const button =
  'rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-white transition hover:bg-pine-dark disabled:cursor-not-allowed disabled:opacity-50';
const describe = (error: unknown) =>
  error instanceof Error ? error.message : 'Unable to reach the room.';

export function LiveMatchingPage({ api, open }: { api: Api; open: (id: string) => void }) {
  const [data, setData] = useState<Status>();
  const [assignment, setAssignment] = useState<Awaited<ReturnType<Api['mine']>> | null>(null);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [drop, setDrop] = useState('');
  const reload = () => refresh((n) => n + 1);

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
      if (current) {
        setData(status);
        setAssignment(draw);
      }
    }
    void load()
      .catch((e) => {
        if (current) setError(describe(e));
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [api, revision]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await action();
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  const host = Boolean(data && data.room.hostId === data.me.userId);
  const eligible =
    data?.members.filter((m) => m.status === 'ACTIVE' && m.userId !== data.me.userId) ?? [];
  const target = eligible.find((m) => m.userId === drop);

  const readiness = data
    ? computeWishlistReadiness(data.members, data.me.userId, data.room.hostId)
    : null;
  const drawEligibility = readiness ? evaluateDrawEligibility(readiness) : null;
  const budgetInfo = data ? formatRoomBudget(data.room.budget) : { kind: 'missing' as const };
  const revealDisplay = data ? formatRevealDate(data.room.revealAt) : null;

  const ownMemberEntry = data?.members.find((m) => m.userId === data.me.userId);
  const ownWishlistReady =
    typeof ownMemberEntry?.wishlistReady === 'boolean'
      ? ownMemberEntry.wishlistReady
      : Array.isArray(data?.me.wishlist)
        ? isOwnWishlistReady(data.me.wishlist)
        : undefined;

  return (
    <section className="mx-auto max-w-2xl space-y-5 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-serif text-3xl font-semibold">
            {data?.room.roomName ?? 'Memory Exchange'}
          </h1>
          {revealDisplay && (
            <p className="mt-1 text-xs text-muted">Unwraps {revealDisplay}</p>
          )}
        </div>
        <button type="button" className="text-sm font-medium underline" disabled={busy} onClick={reload}>
          Refresh room
        </button>
      </header>

      {busy && <p role="status">Checking the room…</p>}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-berry/25 bg-berry/5 px-4 py-3 text-sm text-berry"
        >
          <span>{error}</span>
          <button
            type="button"
            className="font-medium underline"
            disabled={busy}
            onClick={reload}
          >
            Refresh Room
          </button>
        </div>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-2xl border border-pine/25 bg-pine/5 px-4 py-3 text-sm text-pine"
        >
          {notice}
        </p>
      )}

      {data?.room.phase === 'LOBBY' && readiness && drawEligibility && (
        <div className="space-y-5 rounded-3xl border border-line bg-paper p-6">
          <div className="space-y-2">
            <p className="text-sm leading-relaxed text-ink">
              Everyone&apos;s name goes into the same hat. Complete your wishlist before the draw
              begins.
            </p>

            {budgetInfo.kind === 'digital-only' && (
              <p className="rounded-xl border border-pine/25 bg-pine/5 px-3.5 py-2 text-xs font-medium text-pine">
                {budgetInfo.message}
              </p>
            )}
            {budgetInfo.kind === 'physical' && (
              <p className="rounded-xl border border-line bg-cream/60 px-3.5 py-2 text-xs text-ink">
                Physical gift budget:{' '}
                <span className="font-semibold text-pine">{budgetInfo.formatted}</span> · Plus a
                personalised digital keepsake in the app.
              </p>
            )}
          </div>

          <WishlistProgress
            members={data.members}
            currentUserId={data.me.userId}
            hostId={data.room.hostId}
          />

          {host ? (
            <div className="space-y-2 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={busy || !drawEligibility.allowed}
                  className={button}
                  onClick={() => {
                    if (
                      drawEligibility.allowed &&
                      window.confirm(drawEligibility.confirmationMessage)
                    ) {
                      void run(async () => {
                        await api.draw();
                        reload();
                      });
                    }
                  }}
                >
                  {busy ? 'Drawing names…' : 'Start draw'}
                </button>
              </div>
              {!drawEligibility.allowed && (
                <p className="text-xs text-muted">{drawEligibility.reason}</p>
              )}
            </div>
          ) : (
            <div className="space-y-1 border-t border-line pt-4 text-sm">
              {ownWishlistReady === true && (
                <p className="font-medium text-pine">Your wishlist is ready.</p>
              )}
              {ownWishlistReady === false && (
                <p className="font-medium text-berry">
                  Your wishlist is still pending — add at least one item in your room before the
                  draw.
                </p>
              )}
              <p className="text-muted">
                Once everyone is ready, your host can draw names.
              </p>
            </div>
          )}
        </div>
      )}

      {data?.room.phase === 'DRAWN' && (
        <>
          <RecipientCard
            assignment={assignment}
            budget={data.room.budget}
            revealAt={data.room.revealAt}
            onCreateKeepsake={(id) =>
              void run(async () => {
                const latest = await api.mine();
                const decision = resolveKeepsakeOpen(id, latest);
                if (decision.action === 'reassigned') {
                  setAssignment(decision.assignment);
                  setNotice(decision.notice);
                } else {
                  open(decision.assignmentId);
                }
              })
            }
          />
          {host && (
            <section className="space-y-4 rounded-3xl border border-line bg-paper p-6">
              <h2 className="font-serif text-xl">Someone dropped out?</h2>
              <select
                className="w-full rounded-xl border border-line p-3"
                aria-label="Participant leaving"
                disabled={busy}
                value={drop}
                onChange={(e) => setDrop(e.target.value)}
              >
                <option value="">Choose a participant</option>
                {eligible.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={button}
                disabled={busy || !target || eligible.length < 2}
                onClick={() => {
                  if (
                    target &&
                    window.confirm('Remove ' + target.displayName + ' and repair assignments?')
                  ) {
                    void run(async () => {
                      const result = await api.repair(target.userId, data.room.version);
                      setNotice(
                        'Assignments preserved: ' +
                          result.preservedCount +
                          '. Changed: ' +
                          result.changedCount +
                          '.'
                      );
                      reload();
                    });
                  }
                }}
              >
                Repair assignments
              </button>
            </section>
          )}
        </>
      )}

      {data?.room.phase === 'REVEALED' && (
        <p>The exchange has opened. Assignments are locked.</p>
      )}
    </section>
  );
}
