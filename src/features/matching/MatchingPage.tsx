import { useState } from 'react';
import { RecipientCard } from './components/RecipientCard';
import { RepairPanel } from './components/RepairPanel';
import { WishlistProgress } from './components/WishlistProgress';
import {
  computeWishlistReadiness,
  evaluateDrawEligibility,
  formatRevealDate,
  formatRoomBudget,
} from './matchingHelpers';
import {
  MOCK_ASSIGNMENT,
  MOCK_BUDGET_INR,
  MOCK_CURRENT_USER,
  MOCK_DIGITAL_ASSIGNMENT,
  MOCK_DIGITAL_ONLY_BUDGET,
  MOCK_READY_MEMBERS,
  MOCK_REASSIGNED_ASSIGNMENT,
  MOCK_REPAIR_OUTCOMES,
  MOCK_REVEAL_AT,
  MOCK_ROOM_ID,
  MOCK_ROOM_NAME,
  MOCK_WAITING_MEMBERS,
} from './mocks/matchingMock';
import type { MatchingPreviewMode, RepairOutcome, RoomPhase } from './types';

export interface MatchingPageProps {
  roomId?: string;
  initialMode?: MatchingPreviewMode;
  onOpenComposer?: (assignmentId: string) => void;
}

const PREVIEW_TABS: readonly { readonly mode: MatchingPreviewMode; readonly label: string }[] = [
  { mode: 'lobby-waiting', label: 'Lobby (waiting)' },
  { mode: 'lobby-ready', label: 'Lobby (ready)' },
  { mode: 'drawn', label: 'Drawn (₹500)' },
  { mode: 'digital-only', label: 'Digital-only (₹0)' },
  { mode: 'reassigned', label: 'Reassigned' },
  { mode: 'host-repair', label: 'Host repair' },
  { mode: 'revealed', label: 'Revealed' },
];

const REPAIR_SCENARIOS: readonly { readonly kind: RepairOutcome['kind']; readonly label: string }[] = [
  { kind: 'success', label: 'Resolved' },
  { kind: 'consent_required', label: 'Consent needed' },
  { kind: 'impossible', label: 'Impossible' },
];

export function MatchingPage({
  roomId = MOCK_ROOM_ID,
  initialMode = 'lobby-waiting',
  onOpenComposer,
}: MatchingPageProps) {
  const [mode, setMode] = useState<MatchingPreviewMode>(initialMode);
  const [repairScenario, setRepairScenario] = useState<RepairOutcome['kind']>('success');
  const [previewAsHost, setPreviewAsHost] = useState(true);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const phase: RoomPhase =
    mode === 'lobby-waiting' || mode === 'lobby-ready'
      ? 'LOBBY'
      : mode === 'revealed'
        ? 'REVEALED'
        : 'DRAWN';

  const members = mode === 'lobby-waiting' ? MOCK_WAITING_MEMBERS : MOCK_READY_MEMBERS;
  const budget = mode === 'digital-only' ? MOCK_DIGITAL_ONLY_BUDGET : MOCK_BUDGET_INR;
  const budgetInfo = formatRoomBudget(budget);
  const revealDisplay = formatRevealDate(MOCK_REVEAL_AT);

  const assignment =
    phase === 'LOBBY'
      ? null
      : mode === 'reassigned'
        ? MOCK_REASSIGNED_ASSIGNMENT
        : mode === 'digital-only'
          ? MOCK_DIGITAL_ASSIGNMENT
          : MOCK_ASSIGNMENT;

  const isHost =
    mode === 'host-repair' || mode === 'revealed' || (phase === 'LOBBY' && previewAsHost);

  const readiness = computeWishlistReadiness(
    members,
    MOCK_CURRENT_USER.userId,
    MOCK_CURRENT_USER.userId
  );
  const drawEligibility = evaluateDrawEligibility(readiness);

  function handleCreateKeepsake(assignmentId: string) {
    if (onOpenComposer) {
      onOpenComposer(assignmentId);
      return;
    }
    setActionNotice(
      `Local preview: keepsake composer hand-off for "${assignmentId}" in "${roomId}".`
    );
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
          The Memory Exchange · Local UI Preview (No live AWS calls)
        </p>
        <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {MOCK_ROOM_NAME}
        </h1>
        <p className="text-sm text-muted">
          Signed in as <span className="font-medium text-ink">{MOCK_CURRENT_USER.displayName}</span>{' '}
          · Room <span className="font-medium text-ink">{roomId}</span>
          {revealDisplay ? <> · Unwraps {revealDisplay}</> : null}
        </p>
      </header>

      {/* Local preview controls so reviewers can inspect every room state without a backend */}
      <div className="space-y-3 rounded-2xl border border-line bg-paper/80 p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-medium text-muted">Preview state:</span>
          {PREVIEW_TABS.map((tab) => {
            const active = mode === tab.mode;
            return (
              <button
                key={tab.mode}
                type="button"
                onClick={() => {
                  setMode(tab.mode);
                  setActionNotice(null);
                }}
                className={[
                  'rounded-lg px-3 py-1.5 text-xs font-medium transition',
                  active ? 'bg-pine text-white shadow-xs' : 'bg-cream text-muted hover:text-ink',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {phase === 'LOBBY' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
            <span className="mr-1 text-xs text-muted">Lobby role:</span>
            <button
              type="button"
              onClick={() => setPreviewAsHost(true)}
              className={[
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                previewAsHost
                  ? 'border-pine bg-pine/10 text-pine'
                  : 'border-line bg-paper text-muted hover:text-ink',
              ].join(' ')}
            >
              Host view
            </button>
            <button
              type="button"
              onClick={() => setPreviewAsHost(false)}
              className={[
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                !previewAsHost
                  ? 'border-pine bg-pine/10 text-pine'
                  : 'border-line bg-paper text-muted hover:text-ink',
              ].join(' ')}
            >
              Participant view
            </button>
          </div>
        )}

        {mode === 'host-repair' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
            <span className="mr-1 text-xs text-muted">Mock repair outcome:</span>
            {REPAIR_SCENARIOS.map((scenario) => {
              const active = repairScenario === scenario.kind;
              return (
                <button
                  key={scenario.kind}
                  type="button"
                  onClick={() => setRepairScenario(scenario.kind)}
                  className={[
                    'rounded-full border px-3 py-1 text-xs font-medium transition',
                    active
                      ? 'border-berry bg-berry/10 text-berry'
                      : 'border-line bg-paper text-muted hover:text-ink',
                  ].join(' ')}
                >
                  {scenario.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {actionNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl border border-pine/25 bg-pine/5 px-4 py-3 text-xs text-pine"
        >
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="font-medium underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {phase === 'LOBBY' && (
        <div className="space-y-5 rounded-3xl border border-line bg-paper p-6 shadow-xs sm:p-7">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
              Waiting for the draw
            </p>
            <p className="text-sm leading-relaxed text-ink">
              Everyone&apos;s name goes into the same hat. Complete your wishlist before the draw
              begins.
            </p>
            {budgetInfo.kind === 'physical' && (
              <p className="rounded-xl border border-line bg-cream/60 px-3.5 py-2 text-xs text-ink">
                Physical gift budget:{' '}
                <span className="font-semibold text-pine">{budgetInfo.formatted}</span> · Plus a
                personalised digital keepsake in the app.
              </p>
            )}
          </div>

          <WishlistProgress
            members={members}
            currentUserId={MOCK_CURRENT_USER.userId}
            hostId={MOCK_CURRENT_USER.userId}
          />

          {isHost ? (
            <div className="space-y-2 border-t border-line pt-4">
              <button
                type="button"
                disabled={!drawEligibility.allowed}
                onClick={() => {
                  if (drawEligibility.allowed) {
                    setActionNotice(
                      `Local preview: "${drawEligibility.confirmationMessage}" (no live AWS draw triggered).`
                    );
                  }
                }}
                className="rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-white transition hover:bg-pine-dark disabled:cursor-not-allowed disabled:opacity-50"
              >
                Start draw
              </button>
              {!drawEligibility.allowed && (
                <p className="text-xs text-muted">{drawEligibility.reason}</p>
              )}
            </div>
          ) : (
            <p className="border-t border-line pt-4 text-sm text-muted">
              Once everyone has submitted their wishlist, your host can draw names.
            </p>
          )}
        </div>
      )}

      {mode === 'host-repair' && (
        <RepairPanel
          isHost={isHost}
          phase={phase}
          members={members}
          mockOutcome={MOCK_REPAIR_OUTCOMES[repairScenario]}
        />
      )}

      <RecipientCard
        assignment={assignment}
        budget={budget}
        revealAt={MOCK_REVEAL_AT}
        onCreateKeepsake={handleCreateKeepsake}
      />

      {mode === 'revealed' && (
        <RepairPanel
          isHost={isHost}
          phase={phase}
          members={members}
          mockOutcome={MOCK_REPAIR_OUTCOMES[repairScenario]}
        />
      )}
    </section>
  );
}
