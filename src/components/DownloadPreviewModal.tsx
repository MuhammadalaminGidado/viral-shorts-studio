import { useEffect } from 'react';
import { Download, FileText, Film, Loader2, RotateCcw, X } from 'lucide-react';
import type { DownloadPreviewInfo } from '../types/studio';
import { buildTextPreviewSnippet, formatBytes } from '../utils/fileSize';

interface DownloadPreviewModalProps {
  isOpen: boolean;
  title?: string;
  preview: DownloadPreviewInfo | null;
  textContent?: string | null;
  isLoading?: boolean;
  error?: string | null;
  confirmLabel?: string;
  onRetry?: () => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function DownloadPreviewModal({
  isOpen,
  title = 'Download Preview',
  preview,
  textContent = null,
  isLoading = false,
  error = null,
  confirmLabel = 'Confirm Download',
  onRetry,
  onClose,
  onConfirm,
}: DownloadPreviewModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isTextPreview = typeof textContent === 'string';
  const snippetInfo = isTextPreview ? buildTextPreviewSnippet(textContent) : null;
  const formattedSize = preview
    ? `${preview.sizeEstimated && preview.sizeBytes !== null ? '~' : ''}${formatBytes(preview.sizeBytes)}`
    : '—';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto overscroll-contain bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-preview-modal-title"
      data-testid="download-preview-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="my-auto w-full max-w-lg rounded-lg border border-zinc-800 bg-zinc-950 p-5 sm:p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 pb-3 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            {isTextPreview ? (
              <FileText className="h-4 w-4 text-amber-400 shrink-0" />
            ) : (
              <Film className="h-4 w-4 text-amber-400 shrink-0" />
            )}
            <h2
              id="download-preview-modal-title"
              className="text-base font-semibold text-zinc-100 truncate"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close download preview"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading ? (
          <div
            data-testid="download-preview-loading"
            className="flex items-center gap-3 rounded-md border border-zinc-800 bg-zinc-900/50 px-4 py-8 text-xs text-zinc-300"
          >
            <Loader2 className="h-4 w-4 animate-spin text-amber-400 shrink-0" />
            <span>Inspecting remote file name, size, and format...</span>
          </div>
        ) : error ? (
          <div
            data-testid="download-preview-error"
            role="alert"
            className="rounded-md border border-red-500/40 bg-red-950/20 p-4 space-y-3"
          >
            <p className="text-xs text-red-300 break-words">{error}</p>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded border border-red-500/40 bg-red-950/40 px-2.5 py-1.5 text-xs font-medium text-red-200 hover:bg-red-950/70"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Retry Inspection</span>
              </button>
            ) : null}
          </div>
        ) : preview ? (
          <div className="space-y-4">
            <dl className="divide-y divide-zinc-800/80 rounded-md border border-zinc-800 bg-zinc-900/40 text-xs">
              <div className="flex flex-col gap-1 px-3.5 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <dt className="text-zinc-400 shrink-0">File name</dt>
                <dd
                  data-testid="download-preview-filename"
                  className="font-mono text-zinc-100 break-all sm:text-right"
                >
                  {preview.filename}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <dt className="text-zinc-400 shrink-0">File size</dt>
                <dd
                  data-testid="download-preview-size"
                  className="font-mono font-semibold text-amber-400 tabular-nums text-right"
                >
                  {formattedSize}
                  {preview.sizeEstimated && preview.sizeBytes !== null ? (
                    <span className="ml-1.5 font-sans text-[11px] font-normal text-zinc-400">
                      (est.)
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <dt className="text-zinc-400 shrink-0">File type</dt>
                <dd
                  data-testid="download-preview-type"
                  className="text-zinc-200 text-right"
                >
                  {preview.fileType}
                </dd>
              </div>
            </dl>

            {preview.note ? (
              <p className="text-[11px] leading-relaxed text-zinc-400">
                {preview.note}
              </p>
            ) : null}

            {snippetInfo ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>Content preview</span>
                  <span className="font-mono tabular-nums">
                    {snippetInfo.lineCount} {snippetInfo.lineCount === 1 ? 'line' : 'lines'}
                    {snippetInfo.truncated ? ' · truncated' : ''}
                  </span>
                </div>
                <pre
                  data-testid="download-preview-snippet"
                  className="max-h-60 overflow-auto overscroll-contain rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300 whitespace-pre-wrap break-words"
                >
                  {snippetInfo.snippet || '(empty file)'}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-zinc-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="download-preview-confirm-btn"
            disabled={isLoading || (!preview && !error)}
            onClick={onConfirm}
            className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
