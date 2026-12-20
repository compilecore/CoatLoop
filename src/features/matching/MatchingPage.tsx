import { useState } from 'react';
import { RecipientCard } from './components/RecipientCard';
import { RepairPanel } from './components/RepairPanel';
import {
  MOCK_ASSIGNMENT,
  MOCK_CURRENT_USER,
  MOCK_MEMBERS,
  MOCK_REASSIGNED_ASSIGNMENT,
  MOCK_REPAIR_OUTCOMES,
  MOCK_ROOM_ID,
} from './mocks/matchingMock';
import type { MatchingPreviewMode, RepairOutcome, RoomPhase } from './types';

export interface MatchingPageProps {
  roomId?: string;
  initialMode?: MatchingPreviewMode;
  onOpenComposer?: (assignmentId: string) => void;
}

const PREVIEW_TABS: readonly { readonly mode: MatchingPreviewMode; readonly label: string }[] = [
  { mode: 'lobby', label: 'Lobby' },
  { mode: 'drawn', label: 'Drawn' },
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
  initialMode = 'lobby',
  onOpenComposer,
}: MatchingPageProps) {
  const [mode, setMode] = useState<MatchingPreviewMode>(initialMode);
  const [repairScenario, setRepairScenario] = useState<RepairOutcome['kind']>('success');
  const [composerNotice, setComposerNotice] = useState<string | null>(null);

  const phase: RoomPhase =
    mode === 'lobby' ? 'LOBBY' : mode === 'revealed' ? 'REVEALED' : 'DRAWN';

  const assignment =
    mode === 'lobby'
      ? null
      : mode === 'reassigned'
        ? MOCK_REASSIGNED_ASSIGNMENT
        : MOCK_ASSIGNMENT;

  const isHost = mode === 'host-repair' || mode === 'revealed';

  function handleCreateKeepsake(assignmentId: string) {
    if (onOpenComposer) {
      onOpenComposer(assignmentId);
      return;
    }
    setComposerNotice(
      `Composer hand-off triggered for assignment "${assignmentId}" in room "${roomId}".`
    );
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
          The Memory Exchange · Matching Preview
        </p>
        <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Secret Santa matching
        </h1>
        <p className="text-sm text-muted">
          Signed in as <span className="font-medium text-ink">{MOCK_CURRENT_USER.displayName}</span>{' '}
          · Room <span className="font-medium text-ink">{roomId}</span>
        </p>
      </header>

      {/* Local preview controls so reviewers can inspect every room phase without a backend */}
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
                  setComposerNotice(null);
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

      {composerNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl border border-pine/25 bg-pine/5 px-4 py-3 text-xs text-pine"
        >
          <span>{composerNotice}</span>
          <button
            type="button"
            onClick={() => setComposerNotice(null)}
            className="font-medium underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {phase === 'LOBBY' && (
        <div className="rounded-3xl border border-line bg-paper p-6 shadow-xs sm:p-7">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
            Waiting for the draw
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink">
            Everyone&apos;s name goes into the same hat. Complete your wishlist before the draw
            begins.
          </p>
          <p className="mt-2 text-sm text-muted">
            Once everyone has submitted their wishlist, your host can draw names.
          </p>
        </div>
      )}

      {mode === 'host-repair' && (
        <RepairPanel
          isHost={isHost}
          phase={phase}
          members={MOCK_MEMBERS}
          mockOutcome={MOCK_REPAIR_OUTCOMES[repairScenario]}
        />
      )}

      <RecipientCard assignment={assignment} onCreateKeepsake={handleCreateKeepsake} />

      {mode === 'revealed' && (
        <RepairPanel
          isHost={isHost}
          phase={phase}
          members={MOCK_MEMBERS}
          mockOutcome={MOCK_REPAIR_OUTCOMES[repairScenario]}
        />
      )}
    </section>
  );
}
