import { useEffect, useId, useMemo, useState } from 'react';
import type { MatchingMember, RepairOutcome, RoomPhase } from '../types';

export interface RepairPanelProps {
  isHost: boolean;
  phase: RoomPhase;
  members: readonly MatchingMember[];
  /** Mock preview outcome returned when the host confirms a dropout (no real repair runs). */
  mockOutcome: RepairOutcome;
  /** Optional simulated loading delay in ms for local UI preview. */
  mockDelayMs?: number;
}

/**
 * Host-only UI mock for handling a participant dropout.
 * Does NOT execute any repair algorithm, mutate room state, or expose
 * individual giver-recipient pairings.
 */
export function RepairPanel({
  isHost,
  phase,
  members,
  mockOutcome,
  mockDelayMs = 450,
}: RepairPanelProps) {
  const selectId = useId();
  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'ACTIVE'),
    [members]
  );

  const [selectedUserId, setSelectedUserId] = useState<string>(
    () => activeMembers[0]?.userId ?? ''
  );
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RepairOutcome | null>(null);

  useEffect(() => {
    setConfirming(false);
    setResult(null);
  }, [phase, mockOutcome]);

  if (!isHost) {
    return null;
  }

  const isRevealed = phase === 'REVEALED';
  const isDisabled = isRevealed || phase === 'LOBBY' || loading || activeMembers.length === 0;
  const selectedMember = activeMembers.find((m) => m.userId === selectedUserId) ?? null;

  function handleSelectChange(nextUserId: string) {
    setSelectedUserId(nextUserId);
    setConfirming(false);
    setResult(null);
  }

  function handleRequestConfirm() {
    if (isDisabled || !selectedMember) return;
    setResult(null);
    setConfirming(true);
  }

  function handleCancelConfirm() {
    setConfirming(false);
  }

  function handleConfirmDropout() {
    if (isDisabled || !selectedMember) return;
    setConfirming(false);
    setLoading(true);
    setResult(null);

    // Local preview only: no real dropout mutation or matching engine call.
    window.setTimeout(() => {
      setLoading(false);
      setResult(mockOutcome);
    }, mockDelayMs);
  }

  return (
    <section
      aria-labelledby={`${selectId}-heading`}
      className="rounded-3xl border border-line bg-paper p-5 shadow-[0_14px_40px_-24px_rgba(43,33,24,0.22)] sm:p-7"
    >
      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-berry">
          Host controls · UI preview
        </p>
        <h2
          id={`${selectId}-heading`}
          className="font-serif text-xl font-semibold text-ink sm:text-2xl"
        >
          Handle a dropout
        </h2>
        <p className="text-sm leading-relaxed text-muted">
          If someone has to leave, repairs aim to keep as many pairings intact as possible.
          Existing gifts stay private and are never transferred to a new recipient.
        </p>
      </div>

      {isRevealed && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-line bg-cream/70 px-4 py-2.5 text-xs font-medium text-muted"
        >
          Repairs are disabled after the room has been revealed.
        </div>
      )}

      {phase === 'LOBBY' && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-line bg-cream/70 px-4 py-2.5 text-xs font-medium text-muted"
        >
          Dropout repair becomes available after the initial draw.
        </div>
      )}

      <div className="mt-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={selectId} className="text-sm font-medium text-ink">
            Participant leaving the room
          </label>
          <select
            id={selectId}
            value={selectedUserId}
            disabled={isDisabled}
            onChange={(e) => handleSelectChange(e.target.value)}
            className="w-full rounded-xl border border-line bg-cream/40 px-4 py-2.5 text-sm text-ink focus:border-pine focus:bg-paper focus:outline-none focus:ring-2 focus:ring-pine/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {activeMembers.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.displayName}
              </option>
            ))}
          </select>
        </div>

        {!confirming && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleRequestConfirm}
              disabled={isDisabled || !selectedMember}
              className="rounded-xl border border-berry/35 bg-berry/5 px-4 py-2 text-sm font-medium text-berry transition hover:bg-berry/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Preview dropout repair
            </button>
          </div>
        )}

        {confirming && selectedMember && (
          <div
            role="alertdialog"
            aria-label="Confirm participant dropout"
            className="rounded-2xl border border-berry/30 bg-berry/5 p-4"
          >
            <p className="text-sm font-semibold text-ink">
              Remove {selectedMember.displayName} from the exchange?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              This preview only simulates a repair summary. In the live app, existing gifts
              will remain private and no pairings will be shown to the host.
            </p>
            <div className="mt-3.5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={handleCancelConfirm}
                className="rounded-xl border border-line bg-paper px-4 py-1.5 text-xs font-medium text-ink transition hover:bg-cream"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDropout}
                className="rounded-xl bg-berry px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#772329]"
              >
                Confirm dropout
              </button>
            </div>
          </div>
        )}

        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-line bg-cream/60 px-4 py-3 text-xs text-muted"
          >
            Checking minimum-disruption repair preview…
          </div>
        )}

        {result?.kind === 'success' && (
          <div
            role="status"
            className="rounded-2xl border border-pine/25 bg-pine/5 p-4 text-sm text-ink"
          >
            <p className="font-semibold text-pine">Repair preview ready</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl border border-line bg-paper p-3">
                <dt className="text-xs text-muted">Preserved assignments</dt>
                <dd className="mt-1 font-serif text-2xl font-semibold text-pine">
                  {result.preservedCount}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-paper p-3">
                <dt className="text-xs text-muted">Changed assignments</dt>
                <dd className="mt-1 font-serif text-2xl font-semibold text-ink">
                  {result.changedCount}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {result?.kind === 'consent_required' && (
          <div
            role="status"
            className="rounded-2xl border border-gold/55 bg-[#fbf3df] p-4 text-sm text-ink"
          >
            <p className="font-semibold text-ink">Participant consent required</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {result.affectedSealedCount}{' '}
              {result.affectedSealedCount === 1 ? 'participant has' : 'participants have'}{' '}
              already sealed a gift affected by this change. Their sealed gift stays private
              and will not be moved automatically.
            </p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl border border-line bg-paper p-3">
                <dt className="text-xs text-muted">Preserved assignments</dt>
                <dd className="mt-1 font-serif text-2xl font-semibold text-pine">
                  {result.preservedCount}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-paper p-3">
                <dt className="text-xs text-muted">Changed assignments</dt>
                <dd className="mt-1 font-serif text-2xl font-semibold text-ink">
                  {result.changedCount}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {result?.kind === 'impossible' && (
          <div
            role="alert"
            className="rounded-2xl border border-berry/30 bg-berry/5 p-4 text-sm text-ink"
          >
            <p className="font-semibold text-berry">Repair not possible</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{result.reason}</p>
          </div>
        )}
      </div>
    </section>
  );
}
