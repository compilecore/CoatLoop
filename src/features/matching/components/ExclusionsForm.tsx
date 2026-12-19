import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { MatchingMember, RoomPhase } from '../types';

export interface ExclusionsFormProps {
  members: readonly MatchingMember[];
  currentUserId: string;
  initialExcludedIds?: readonly string[];
  phase: RoomPhase;
  isSaving?: boolean;
  saveError?: string | null;
  saveSuccess?: boolean;
  onSave?: (excludedIds: string[]) => Promise<void> | void;
}

export function ExclusionsForm({
  members,
  currentUserId,
  initialExcludedIds = [],
  phase,
  isSaving: externalSaving,
  saveError: externalError = null,
  saveSuccess: externalSuccess = false,
  onSave,
}: ExclusionsFormProps) {
  const headingId = useId();
  const helperId = useId();

  // Only active participants other than the current user are eligible for selection.
  const eligibleMembers = useMemo(
    () => members.filter((m) => m.status === 'ACTIVE' && m.userId !== currentUserId),
    [members, currentUserId]
  );

  const eligibleIdSet = useMemo(
    () => new Set(eligibleMembers.map((m) => m.userId)),
    [eligibleMembers]
  );

  const sanitizeIds = useCallback(
    (ids: readonly string[]) =>
      Array.from(new Set(ids.filter((id) => id !== currentUserId && eligibleIdSet.has(id)))),
    [currentUserId, eligibleIdSet]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    sanitizeIds(initialExcludedIds)
  );
  const [localSaving, setLocalSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState(false);

  // Sync local selection if the parent swaps mock presets or initial preferences.
  useEffect(() => {
    setSelectedIds(sanitizeIds(initialExcludedIds));
    setLocalError(null);
    setLocalSuccess(false);
  }, [sanitizeIds, initialExcludedIds]);

  const isLocked = phase !== 'LOBBY';
  const isBusy = Boolean(externalSaving ?? localSaving);
  const errorMessage = externalError ?? localError;
  const showSuccess = externalSuccess || localSuccess;
  const isDisabled = isLocked || isBusy;

  function toggleMember(userId: string) {
    if (isDisabled) return;
    if (userId === currentUserId || !eligibleIdSet.has(userId)) {
      setLocalError('That participant cannot be selected.');
      return;
    }

    setLocalError(null);
    setLocalSuccess(false);
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  function handleClear() {
    if (isDisabled) return;
    setLocalError(null);
    setLocalSuccess(false);
    setSelectedIds([]);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isDisabled) return;

    const cleaned = sanitizeIds(selectedIds);
    if (cleaned.length !== selectedIds.length) {
      setLocalError('Some selected participants are no longer eligible.');
      setSelectedIds(cleaned);
      return;
    }

    setLocalError(null);
    setLocalSuccess(false);
    setLocalSaving(true);

    try {
      await onSave?.(cleaned);
      setLocalSuccess(true);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Could not save your preferences. Please try again.'
      );
    } finally {
      setLocalSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      aria-labelledby={headingId}
      aria-describedby={helperId}
      className="rounded-3xl border border-line bg-paper p-5 shadow-[0_14px_40px_-24px_rgba(43,33,24,0.22)] sm:p-7"
    >
      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
          Private preferences
        </p>
        <h2 id={headingId} className="font-serif text-xl font-semibold text-ink sm:text-2xl">
          Anyone you shouldn&apos;t draw?
        </h2>
        <p id={helperId} className="text-sm leading-relaxed text-muted">
          Choose anyone you&apos;d prefer not to be matched with. Your choices stay private.
        </p>
      </div>

      {isLocked && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-gold/45 bg-[#fbf3df] px-4 py-2.5 text-xs font-medium text-ink"
        >
          {phase === 'DRAWN'
            ? 'Exclusions are locked because names have already been drawn.'
            : 'Exclusions are closed because this room has been revealed.'}
        </div>
      )}

      <fieldset disabled={isDisabled} className="mt-5 space-y-2.5">
        <legend className="sr-only">Eligible participants to exclude</legend>

        {eligibleMembers.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-6 text-center text-sm text-muted">
            No other active participants are in this room yet.
          </p>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {eligibleMembers.map((member) => {
              const checked = selectedIds.includes(member.userId);
              const checkboxId = `${headingId}-${member.userId}`;
              return (
                <label
                  key={member.userId}
                  htmlFor={checkboxId}
                  className={[
                    'flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm transition',
                    checked
                      ? 'border-pine bg-pine/5 text-ink'
                      : 'border-line bg-cream/40 text-ink/90 hover:border-pine/40 hover:bg-cream',
                    isDisabled ? 'cursor-not-allowed opacity-65' : '',
                  ].join(' ')}
                >
                  <span className="font-medium">{member.displayName}</span>
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={checked}
                    disabled={isDisabled}
                    onChange={() => toggleMember(member.userId)}
                    className="h-4 w-4 rounded border-line accent-[#214e3d] focus:ring-2 focus:ring-pine/30"
                  />
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      {errorMessage && (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-berry/25 bg-berry/5 px-3.5 py-2 text-xs text-berry"
        >
          {errorMessage}
        </p>
      )}

      {showSuccess && !errorMessage && (
        <p
          role="status"
          aria-live="polite"
          className="mt-4 flex items-center gap-2 rounded-xl border border-pine/20 bg-pine/5 px-3.5 py-2 text-xs font-medium text-pine"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-pine" />
          Preferences saved privately.
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <span className="text-xs text-muted">
          {selectedIds.length === 0
            ? 'No exclusions selected'
            : `${selectedIds.length} ${selectedIds.length === 1 ? 'person' : 'people'} excluded`}
        </span>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleClear}
            disabled={isDisabled || selectedIds.length === 0}
            className="rounded-xl border border-line px-4 py-2 text-xs font-medium text-muted transition hover:bg-cream hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            Clear all
          </button>
          <button
            type="submit"
            disabled={isDisabled}
            className="rounded-xl bg-pine px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-pine-dark disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isBusy ? 'Saving…' : 'Save Preferences'}
          </button>
        </div>
      </div>
    </form>
  );
}
