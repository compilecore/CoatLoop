import { useEffect, useRef, useState } from 'react';
import { formatBytes, validatePhotoFile } from './prompts';

export type UploadStatus = 'idle' | 'uploading' | 'uploaded' | 'error';

interface PhotoUploaderProps {
  previewUrl: string | null;
  status: UploadStatus;
  progress: number;
  errorMessage: string | null;
  fileName: string | null;
  fileSize: number | null;
  disabled?: boolean;
  onFileSelected: (file: File) => void;
  onRetry: () => void;
  onRemove: () => void;
  onValidationError: (message: string) => void;
}

export function PhotoUploader({
  previewUrl,
  status,
  progress,
  errorMessage,
  fileName,
  fileSize,
  disabled = false,
  onFileSelected,
  onRetry,
  onRemove,
  onValidationError,
}: PhotoUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Clean up drag highlight if user cancels outside window
  useEffect(() => {
    const clear = () => setIsDragging(false);
    window.addEventListener('dragend', clear);
    return () => window.removeEventListener('dragend', clear);
  }, []);

  function handleCandidateFile(file: File | undefined) {
    if (!file || disabled) return;
    const problem = validatePhotoFile(file);
    if (problem) {
      onValidationError(problem);
      return;
    }
    onFileSelected(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    handleCandidateFile(e.dataTransfer.files?.[0]);
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    handleCandidateFile(e.target.files?.[0]);
    // Reset so selecting the exact same file again still triggers onChange
    e.target.value = '';
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <label className="text-sm font-medium text-ink">
          Shared memory photo <span className="font-normal text-muted">(optional)</span>
        </label>
        <span className="text-xs text-muted">JPEG, PNG, or WebP · Max 5 MB</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleInputChange}
        disabled={disabled}
        className="hidden"
        aria-label="Choose a photo"
      />

      {!previewUrl ? (
        <div
          role="button"
          tabIndex={disabled ? -1 : 0}
          onClick={() => !disabled && inputRef.current?.click()}
          onKeyDown={(e) => {
            if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={[
            'group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition',
            isDragging
              ? 'border-pine bg-pine/5'
              : 'border-line bg-cream/60 hover:border-pine/50 hover:bg-cream',
            disabled ? 'cursor-not-allowed opacity-60' : '',
          ].join(' ')}
        >
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-paper shadow-sm ring-1 ring-line">
            <svg
              className="h-5 w-5 text-pine"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="m21 15-5-5L5 21" />
            </svg>
          </div>
          <p className="text-sm font-medium text-ink">
            Drop a photo here, or <span className="text-pine underline underline-offset-2">browse</span>
          </p>
          <p className="mt-1 text-xs text-muted">
            One favorite snapshot — private until reveal day.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-paper shadow-xs">
          <div className="relative bg-[#f2ebe0]">
            <img
              src={previewUrl}
              alt="Memory preview"
              className="max-h-72 w-full object-contain"
            />
            {status === 'uploading' && (
              <div className="absolute inset-0 flex items-center justify-center bg-ink/35 backdrop-blur-[1px]">
                <span className="rounded-full bg-paper/95 px-3 py-1 text-xs font-medium text-ink shadow">
                  Uploading… {progress}%
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2.5 p-3.5">
            {status === 'uploading' && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                <div
                  className="h-full rounded-full bg-pine transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ink">
                  {fileName ?? 'Attached photo'}
                  {fileSize ? <span className="ml-1.5 font-normal text-muted">({formatBytes(fileSize)})</span> : null}
                </p>
                <p
                  className={[
                    'text-xs',
                    status === 'error'
                      ? 'text-berry'
                      : status === 'uploaded'
                        ? 'text-pine'
                        : 'text-muted',
                  ].join(' ')}
                >
                  {status === 'uploading' && `Uploading… ${progress}%`}
                  {status === 'uploaded' && 'Photo uploaded safely'}
                  {status === 'error' && (errorMessage ?? 'Upload failed')}
                  {status === 'idle' && 'Ready'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {status === 'error' && (
                  <button
                    type="button"
                    onClick={onRetry}
                    disabled={disabled}
                    className="rounded-lg bg-pine px-3 py-1.5 text-xs font-medium text-white transition hover:bg-pine-dark disabled:opacity-50"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRemove}
                  disabled={disabled || status === 'uploading'}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-muted transition hover:border-berry/40 hover:text-berry disabled:opacity-50"
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {!previewUrl && errorMessage && (
        <p role="alert" className="rounded-xl border border-berry/25 bg-berry/5 px-3 py-2 text-xs text-berry">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
