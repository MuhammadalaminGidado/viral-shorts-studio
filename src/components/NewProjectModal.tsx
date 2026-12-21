import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { slugifyProjectName } from '../utils/timecode';
import { ProcessProgressBar } from './ProcessProgressBar';

interface NewProjectModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onCreate: (data: { title: string; youtubeUrl: string; slug: string }) => void;
}

export function NewProjectModal({
  isOpen,
  isSubmitting,
  onClose,
  onCreate,
}: NewProjectModalProps) {
  const [title, setTitle] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const computedSlug = slugifyProjectName(customSlug || title);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a project title.');
      return;
    }
    setError(null);
    onCreate({
      title: title.trim(),
      youtubeUrl: youtubeUrl.trim(),
      slug: computedSlug,
    });
    setTitle('');
    setYoutubeUrl('');
    setCustomSlug('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto overscroll-contain bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-modal-title"
    >
      <div className="my-auto w-full max-w-md rounded-lg border border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
          <h2
            id="new-project-modal-title"
            className="text-base font-semibold text-zinc-100"
          >
            New Video Project
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new project modal"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="new-project-title"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Project Title
            </label>
            <input
              id="new-project-title"
              type="text"
              placeholder="e.g. Creator Economy Deep Dive"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              autoFocus
            />
          </div>

          <div>
            <label
              htmlFor="new-project-url"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Source Video URL (optional)
            </label>
            <input
              id="new-project-url"
              type="url"
              placeholder="YouTube, Google Drive, Vimeo, X, or direct .mp4 URL"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="new-project-slug"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Folder Slug
            </label>
            <input
              id="new-project-slug"
              type="text"
              placeholder={computedSlug}
              value={customSlug}
              onChange={(e) => setCustomSlug(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
            <p className="mt-1.5 font-mono text-[11px] text-zinc-500">
              ~/Desktop/shorts_projects/{computedSlug}/
            </p>
          </div>

          {error ? (
            <p className="text-xs text-red-400" role="alert">
              {error}
            </p>
          ) : null}

          {isSubmitting ? (
            <ProcessProgressBar
              compact
              label="Creating project workspace"
              stages={[
                { at: 0, label: 'Creating source/, assets/, captions/, output/ directories...' },
                { at: 60, label: 'Initializing project.json...' },
              ]}
            />
          ) : null}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {isSubmitting ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
