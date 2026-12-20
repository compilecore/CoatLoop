import {
  formatRecipientWishlist,
  formatRevealDate,
  formatRoomBudget,
} from '../matchingHelpers';
import type { RecipientAssignment } from '../types';

export interface RecipientCardProps {
  assignment: Pick<
    RecipientAssignment,
    'assignmentId' | 'recipientName' | 'recipientWishlist' | 'reassigned'
  > | null;
  budget?: number | null;
  revealAt?: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onCreateKeepsake?: (assignmentId: string) => void;
}

/**
 * Displays ONLY the authenticated user's single assigned recipient, clearly
 * distinguishing the physical gift (wishlist + room budget) from the
 * personalised digital keepsake created inside the app.
 * Never accepts or exposes the complete room matching graph.
 */
export function RecipientCard({
  assignment,
  budget,
  revealAt,
  loading = false,
  error = null,
  onRetry,
  onCreateKeepsake,
}: RecipientCardProps) {
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-3xl border border-line bg-paper p-7 text-center shadow-sm"
      >
        <p className="text-sm text-muted">Fetching your secret match…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-3xl border border-berry/25 bg-paper p-6 text-center shadow-sm sm:p-7"
      >
        <p className="font-serif text-lg font-semibold text-ink">
          Couldn&apos;t load your assignment
        </p>
        <p className="mt-1.5 text-sm text-muted">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 rounded-xl bg-pine px-4 py-2 text-sm font-medium text-white transition hover:bg-pine-dark"
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  if (!assignment) {
    return (
      <div className="rounded-3xl border border-dashed border-line bg-paper/80 p-7 text-center">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">
          Your match
        </p>
        <h2 className="mt-2 font-serif text-xl font-semibold text-ink">
          No assignment yet
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          Once the host draws names, your recipient will appear privately right here.
        </p>
      </div>
    );
  }

  const budgetInfo = formatRoomBudget(budget);
  const formattedReveal = formatRevealDate(revealAt);
  const wishlistInfo = formatRecipientWishlist(assignment.recipientWishlist);

  return (
    <article className="overflow-hidden rounded-3xl border border-line bg-paper shadow-[0_18px_50px_-24px_rgba(43,33,24,0.28)]">
      <div className="h-1.5 w-full bg-gradient-to-r from-pine via-gold to-berry" />

      <div className="p-6 sm:p-8">
        {assignment.reassigned && (
          <div
            role="status"
            className="mb-5 rounded-2xl border border-gold/50 bg-[#fbf3df] px-4 py-3 text-xs leading-relaxed text-ink"
          >
            <span className="font-semibold">Your match was updated.</span> Someone left the
            room, so we safely paired you with a new recipient. Any previous draft remains
            private and won&apos;t carry over.
          </div>
        )}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
              Your Secret Santa match
            </p>
            <h2 className="mt-1.5 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              You&apos;re {assignment.recipientName}&apos;s Secret Santa!
            </h2>
          </div>

          {formattedReveal && (
            <div className="rounded-xl border border-line bg-cream/70 px-3 py-1.5 text-xs text-muted">
              Unwraps <span className="font-medium text-ink">{formattedReveal}</span>
            </div>
          )}
        </div>

        <div className="my-5 h-px w-16 bg-gold/60" />

        {budgetInfo.kind === 'digital-only' ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-pine/25 bg-pine/5 px-4 py-3 text-sm font-medium text-pine">
              {budgetInfo.message}
            </div>

            {wishlistInfo.kind !== 'empty' && (
              <div className="rounded-2xl border border-line bg-cream/60 p-4">
                <p className="text-xs font-medium uppercase tracking-[0.1em] text-muted">
                  Ideas from {assignment.recipientName}
                </p>
                {wishlistInfo.kind === 'items' ? (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink/90">
                    {wishlistInfo.items.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                    {wishlistInfo.text}
                  </p>
                )}
              </div>
            )}

            <section className="rounded-2xl border border-line bg-cream/60 p-4 sm:p-5">
              <p className="text-xs font-medium uppercase tracking-[0.1em] text-berry">
                The gift only you can make
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                A little memory, a photograph or something you&apos;ve always wanted to say.
              </p>
            </section>
          </div>
        ) : (
          <div className="space-y-4">
            <section className="space-y-3 rounded-2xl border border-line bg-cream/60 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-[0.1em] text-pine">
                  The gift you pick
                </p>
                {budgetInfo.kind === 'physical' && (
                  <span className="rounded-full border border-pine/25 bg-paper px-3 py-0.5 text-xs font-semibold text-pine">
                    Budget: {budgetInfo.formatted}
                  </span>
                )}
              </div>

              <div>
                <p className="text-xs font-medium text-muted">
                  {assignment.recipientName}&apos;s wishlist
                </p>
                {wishlistInfo.kind === 'items' ? (
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink/90">
                    {wishlistInfo.items.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                ) : wishlistInfo.kind === 'text' ? (
                  <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                    {wishlistInfo.text}
                  </p>
                ) : (
                  <p className="mt-1.5 text-sm italic text-muted">
                    No wishlist added yet — surprise them with something thoughtful.
                  </p>
                )}
              </div>

              <p className="text-xs leading-relaxed text-muted">
                Pick something from their wishlist or surprise them with something thoughtful
                {budgetInfo.kind === 'physical' ? ' within the room budget' : ''}, and arrange
                delivery outside the app.
              </p>
            </section>

            <section className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
              <p className="text-xs font-medium uppercase tracking-[0.1em] text-berry">
                The gift only you can make
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink/90">
                Pair your physical gift with a personalised digital keepsake — a little memory,
                a photograph or something you&apos;ve always wanted to say.
              </p>
            </section>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted">Only you can see this pairing.</p>
          <button
            type="button"
            onClick={() => onCreateKeepsake?.(assignment.assignmentId)}
            className="rounded-xl bg-berry px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#772329] focus:outline-none focus:ring-2 focus:ring-berry/30"
          >
            Create a keepsake
          </button>
        </div>
      </div>
    </article>
  );
}
