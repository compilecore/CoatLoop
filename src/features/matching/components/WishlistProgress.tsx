import { useMemo } from 'react';
import { computeWishlistReadiness } from '../matchingHelpers';
import type { MatchingMember } from '../types';

export interface WishlistProgressProps {
  members: readonly MatchingMember[];
  currentUserId: string;
  hostId?: string;
}

/**
 * Displays active participants' wishlist readiness without ever exposing
 * anyone's private wishlist items. Falls back cleanly to a neutral message
 * when an older room API does not include `wishlistReady` on every member.
 */
export function WishlistProgress({
  members,
  currentUserId,
  hostId,
}: WishlistProgressProps) {
  const summary = useMemo(
    () => computeWishlistReadiness(members, currentUserId, hostId),
    [members, currentUserId, hostId]
  );

  const statusMessage = useMemo(() => {
    if (summary.activeCount === 0) {
      return 'No active participants in this room yet.';
    }
    if (!summary.hasAllReadiness) {
      return 'Wishlist readiness will be checked when the host starts the draw.';
    }
    if (summary.activeCount < 2) {
      return 'At least two friends are needed to start.';
    }
    if (summary.pendingCount === 1) {
      return 'Waiting for 1 more wishlist.';
    }
    if (summary.pendingCount > 1) {
      return `Waiting for ${summary.pendingCount} more wishlists.`;
    }
    return "Everyone's ready. Time to draw names!";
  }, [summary]);

  return (
    <div className="space-y-4 rounded-2xl border border-line bg-cream/55 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-[0.12em] text-pine">
          Wishlist readiness
        </p>
        {summary.hasAllReadiness && summary.activeCount > 0 && (
          <p className="text-sm font-semibold tabular-nums text-ink">
            {summary.readyCount} of {summary.activeCount} wishlists ready
          </p>
        )}
      </div>

      {summary.hasAllReadiness && summary.activeCount > 0 && (
        <div
          role="progressbar"
          aria-label="Wishlist readiness"
          aria-valuemin={0}
          aria-valuemax={summary.activeCount}
          aria-valuenow={summary.readyCount}
          aria-valuetext={`${summary.readyCount} of ${summary.activeCount} wishlists ready`}
          className="h-2 w-full overflow-hidden rounded-full bg-line"
        >
          <div
            className="h-full rounded-full bg-pine transition-all duration-200"
            style={{ width: `${summary.progressPercent}%` }}
          />
        </div>
      )}

      <p
        role="status"
        className={[
          'text-sm font-medium',
          summary.allReady ? 'text-pine' : 'text-muted',
        ].join(' ')}
      >
        {statusMessage}
      </p>

      {summary.members.length > 0 && (
        <ul className="divide-y divide-line/70 rounded-xl border border-line bg-paper px-3.5">
          {summary.members.map((member) => {
            const statusText =
              member.wishlistReady === true
                ? 'Ready'
                : member.wishlistReady === false
                  ? 'Pending'
                  : 'Joined';

            return (
              <li
                key={member.userId}
                className="flex items-center justify-between gap-3 py-2.5 text-sm"
              >
                <span className="truncate font-medium text-ink">
                  {member.displayName}
                  {member.isCurrentUser ? ' (You)' : ''}
                  {member.isHost ? (
                    <span className="ml-1.5 text-xs font-normal text-muted">· Host</span>
                  ) : null}
                </span>

                <span
                  className={[
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                    member.wishlistReady === true
                      ? 'border-pine/30 bg-pine/10 text-pine'
                      : member.wishlistReady === false
                        ? 'border-gold/50 bg-[#fbf3df] text-ink'
                        : 'border-line bg-cream text-muted',
                  ].join(' ')}
                >
                  <span aria-hidden="true">
                    {member.wishlistReady === true
                      ? '✓'
                      : member.wishlistReady === false
                        ? '○'
                        : '•'}
                  </span>
                  {statusText}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
