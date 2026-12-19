interface CardPreviewProps {
  title: string;
  letter: string;
  photoUrl: string | null;
  handwritten: boolean;
  sealed?: boolean;
  sealedAt?: string | null;
  photoAttachedWithoutPreview?: boolean;
}

export function CardPreview({
  title,
  letter,
  photoUrl,
  handwritten,
  sealed = false,
  sealedAt = null,
  photoAttachedWithoutPreview = false,
}: CardPreviewProps) {
  const formattedSealedAt = sealedAt
    ? new Date(sealedAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  return (
    <article className="mx-auto max-w-2xl overflow-hidden rounded-3xl border border-line bg-paper shadow-[0_18px_50px_-24px_rgba(43,33,24,0.28)]">
      {/* Subtle decorative top band */}
      <div className="h-1.5 w-full bg-gradient-to-r from-pine via-gold to-berry" />

      <div className="p-6 sm:p-10">
        {sealed && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-pine/20 bg-pine/5 px-4 py-2.5 text-sm text-pine">
            <span className="flex items-center gap-2 font-medium">
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              Sealed and waiting for reveal day!
            </span>
            {formattedSealedAt && (
              <span className="text-xs text-pine/80">Sealed {formattedSealedAt}</span>
            )}
          </div>
        )}

        {photoUrl ? (
          <figure className="mb-7 overflow-hidden rounded-2xl border border-line bg-[#f2ebe0] p-2 shadow-sm">
            <img
              src={photoUrl}
              alt={title || 'Memory keepsake photo'}
              className="max-h-96 w-full rounded-xl object-contain"
            />
          </figure>
        ) : photoAttachedWithoutPreview ? (
          <div className="mb-7 rounded-2xl border border-dashed border-line bg-cream px-4 py-6 text-center text-xs text-muted">
            Photo attached (preview omitted in local browser storage for large files)
          </div>
        ) : null}

        <h2 className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {title.trim() || <span className="italic text-muted/60">Untitled memory</span>}
        </h2>

        <div className="my-5 h-px w-16 bg-gold/60" />

        <p
          className={[
            'whitespace-pre-wrap break-words text-ink/90',
            handwritten
              ? 'font-hand text-2xl leading-relaxed sm:text-[1.7rem]'
              : 'text-[15.5px] leading-7',
          ].join(' ')}
        >
          {letter.trim() || (
            <span className="italic text-muted/60">Your letter will appear here…</span>
          )}
        </p>

        {/* Intentionally omits the sender's name to match the recipient's pre-flip view */}
        <div className="mt-8 flex items-center justify-end border-t border-line/70 pt-4 text-xs text-muted">
          Signature stays hidden until the final tap on reveal day.
        </div>
      </div>
    </article>
  );
}
