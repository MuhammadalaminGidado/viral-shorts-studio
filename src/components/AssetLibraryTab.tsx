import { useRef, useState, type ChangeEvent } from 'react';
import { FolderOpen, Music, Trash2, Upload } from 'lucide-react';
import type {
  AssetCategory,
  AssetItem,
  AssetScope,
  ProjectData,
} from '../types/studio';
import type { ProgressUpdate } from '../utils/processProgress';
import { MediaFallbackImage } from './MediaFallbackImage';
import { ProcessProgressBar } from './ProcessProgressBar';

interface AssetLibraryTabProps {
  project: ProjectData;
  sharedAssets: AssetItem[];
  isUploading: boolean;
  isDeleting: boolean;
  uploadProgress: ProgressUpdate | null;
  uploadError: string | null;
  onUploadAsset: (payload: {
    file: File;
    name: string;
    category: AssetCategory;
    scope: AssetScope;
    previewDataUrl: string;
  }) => Promise<void>;
  onDeleteAsset: (assetId: string) => void;
}

const CATEGORIES: Array<{ id: AssetCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All Assets' },
  { id: 'logo', label: 'Logos' },
  { id: 'overlay', label: 'Timed Overlays' },
  { id: 'bgImage', label: 'Backgrounds' },
  { id: 'hookImage', label: 'Hook Images' },
  { id: 'bgm', label: 'BGM Audio' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetLibraryTab({
  project,
  sharedAssets,
  isUploading,
  isDeleting,
  uploadProgress,
  uploadError,
  onUploadAsset,
  onDeleteAsset,
}: AssetLibraryTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<AssetCategory | 'all'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | AssetScope>('all');

  // Staged file state — STRICT NO AUTO-UPLOAD ON SELECT
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState<string>('');
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<AssetCategory>('logo');
  const [saveToShared, setSaveToShared] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setStagedFile(file);
    setAssetName(file.name.replace(/\.[^/.]+$/, ''));

    if (file.type.startsWith('audio/')) {
      setAssetCategory('bgm');
      setStagedPreviewUrl('');
    } else if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setStagedPreviewUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);
    } else {
      setStagedPreviewUrl('');
    }
  };

  const handleExplicitUpload = async () => {
    if (!stagedFile) return;
    await onUploadAsset({
      file: stagedFile,
      name: assetName.trim() || stagedFile.name,
      category: assetCategory,
      scope: saveToShared ? 'shared' : 'project',
      previewDataUrl: stagedPreviewUrl,
    });
    setStagedFile(null);
    setStagedPreviewUrl('');
    setAssetName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const combinedAssets = [
    ...project.assets,
    ...sharedAssets,
  ].filter((asset) => {
    if (categoryFilter !== 'all' && asset.category !== categoryFilter) return false;
    if (scopeFilter !== 'all' && asset.scope !== scopeFilter) return false;
    return true;
  });

  return (
    <div className="space-y-8">
      {/* Upload Staging Area (Explicit Upload Button Required) */}
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 md:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Stage & Upload Asset
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Preserves original files alongside generated thumbnails in{' '}
              <span className="font-mono text-zinc-300">{project.slug}/assets/</span>{' '}
              or <span className="font-mono text-zinc-300">_shared_assets/</span>.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5">
            <label
              htmlFor="asset-file-input"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Select File (PNG, JPG, WebP, MP3, WAV)
            </label>
            <input
              ref={fileInputRef}
              id="asset-file-input"
              type="file"
              accept="image/*,audio/*"
              onChange={handleFileChange}
              className="block w-full cursor-pointer rounded-md border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 file:mr-3 file:border-0 file:border-r file:border-zinc-800 file:bg-zinc-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-zinc-200 hover:file:bg-zinc-800"
            />

            {stagedFile ? (
              <div
                data-testid="staged-asset-preview"
                className="mt-3 flex items-center gap-3 rounded-md border border-zinc-800 bg-zinc-950 p-3"
              >
                {stagedPreviewUrl ? (
                  <img
                    src={stagedPreviewUrl}
                    alt={`Staged preview of ${stagedFile.name}`}
                    className="h-14 w-14 rounded object-cover border border-zinc-800 shrink-0"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded border border-zinc-800 bg-zinc-900 shrink-0">
                    <Music className="h-5 w-5 text-amber-400" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-100 truncate">
                    {stagedFile.name}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                    {formatBytes(stagedFile.size)} · Ready to upload
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-zinc-500">
                Choosing a file previews it locally first — click Upload Asset to save.
              </p>
            )}
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="asset-display-name"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Asset Name
              </label>
              <input
                id="asset-display-name"
                type="text"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="e.g. Sponsor Bug Light"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="asset-category-select"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Asset Role
              </label>
              <select
                id="asset-category-select"
                value={assetCategory}
                onChange={(e) => setAssetCategory(e.target.value as AssetCategory)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                <option value="logo">Persistent Logo (--logo)</option>
                <option value="overlay">Timed Overlay (--overlay)</option>
                <option value="bgImage">9:16 Background Image</option>
                <option value="hookImage">3.0s Still Hook Image</option>
                <option value="bgm">Background Music (--bgm)</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToShared}
                  onChange={(e) => setSaveToShared(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 accent-amber-500"
                />
                <span>
                  Save to reusable <span className="font-mono">_shared_assets/</span> library
                </span>
              </label>

              <button
                type="button"
                disabled={!stagedFile || isUploading}
                onClick={() => void handleExplicitUpload()}
                className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{isUploading ? 'Uploading...' : 'Upload Asset'}</span>
              </button>
            </div>

            {(isUploading || isDeleting) ? (
              <div className="sm:col-span-2">
                <ProcessProgressBar
                  testId="asset-progress-bar"
                  compact
                  label={isUploading ? 'Uploading asset' : 'Removing asset'}
                  progress={isUploading ? (uploadProgress?.progress ?? null) : null}
                  stage={isUploading ? uploadProgress?.stage : undefined}
                  stages={
                    isUploading
                      ? [
                          { at: 0, label: 'Transferring original file...' },
                          { at: 75, label: 'Generating preview thumbnail & saving metadata...' },
                        ]
                      : [{ at: 0, label: 'Removing file & preview thumbnail...' }]
                  }
                />
              </div>
            ) : null}

            {uploadError ? (
              <p className="sm:col-span-2 text-xs text-red-400" role="alert">
                {uploadError}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* Asset Filters & Grid */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 p-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  categoryFilter === cat.id
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 p-1">
            {(
              [
                { id: 'all', label: 'All Scopes' },
                { id: 'project', label: 'Project Only' },
                { id: 'shared', label: 'Shared Logos' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setScopeFilter(s.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  scopeFilter === s.id
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {combinedAssets.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center">
            <FolderOpen className="mx-auto h-6 w-6 text-zinc-600 mb-2" />
            <p className="text-sm font-medium text-zinc-300">
              No matching assets in this view
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Select a file above and click Upload Asset to add logos, backgrounds, or BGM.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {combinedAssets.map((asset) => (
              <article
                key={asset.id}
                className="flex flex-col justify-between rounded-lg border border-zinc-800 bg-zinc-900/30 p-3.5"
              >
                <div className="flex gap-3 items-start">
                  {asset.category === 'bgm' ? (
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border border-zinc-800 bg-zinc-950">
                      <Music className="h-5 w-5 text-amber-400" />
                    </div>
                  ) : (
                    <MediaFallbackImage
                      src={asset.previewUrl}
                      alt={asset.name}
                      className="h-16 w-16 shrink-0 rounded object-cover border border-zinc-800"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-zinc-100 truncate">
                      {asset.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <span>{asset.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {asset.scope === 'shared' ? 'Shared library' : 'Project folder'}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-500 truncate">
                      {asset.relativePath}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-zinc-800/80 pt-2.5 text-[11px] text-zinc-500">
                  <span className="font-mono tabular-nums truncate max-w-[180px]">
                    {asset.originalFilename} · {formatBytes(asset.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete '${asset.name}'`}
                    onClick={() => onDeleteAsset(asset.id)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-400 hover:bg-red-500/10 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
