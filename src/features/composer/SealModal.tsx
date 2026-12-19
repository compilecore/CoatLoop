import { useEffect } from 'react';

interface SealModalProps {
  open: boolean;
  sealing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SealModal({ open, sealing, error, onCancel, onConfirm }: SealModalProps) {
  useEffect(() => {
    if (!open || sealing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, sealing, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seal-modal-title"
      onClick={() => !sealing && onCancel()}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-line bg-paper p-6 shadow-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-berry/10 text-berry">
          <svg
            className="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>

        <h3 id="seal-modal-title" className="font-serif text-xl font-semibold text-ink">
          Seal this keepsake?
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Once sealed, you can&apos;t edit this card.
        </p>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-berry/25 bg-berry/5 px-3 py-2 text-xs text-berry"
          >
            {error}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={sealing}
            className="rounded-xl border border-line px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream disabled:opacity-50"
          >
            Keep editing
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sealing}
            className="rounded-xl bg-berry px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#772329] disabled:opacity-60"
          >
            {sealing ? 'Sealing…' : 'Seal card'}
          </button>
        </div>
      </div>
    </div>
  );
}
