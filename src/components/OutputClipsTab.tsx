import { useEffect, useState } from 'react';
import { Check, Copy, Download, FolderOpen, Play, X } from 'lucide-react';
import type { OutputClip, ProjectData } from '../types/studio';
import { MediaFallbackImage } from './MediaFallbackImage';

interface OutputClipsTabProps {
  project: ProjectData;
  onGoToStudio: () => void;
}

export function OutputClipsTab({ project, onGoToStudio }: OutputClipsTabProps) {
  const [playingClip, setPlayingClip] = useState<OutputClip | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!playingClip) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlayingClip(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [playingClip]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleOpenFolder = (clip: OutputClip) => {
    setFolderNotice(`${project.folderPath}/${clip.videoPath}`);
    setTimeout(() => setFolderNotice(null), 3500);
  };

  const handleDownload = (clip: OutputClip) => {
    if (clip.videoUrl) {
      const a = document.createElement('a');
      a.href = clip.videoUrl;
      a.download = clip.filename;
      a.click();
      return;
    }
    // In Mock Mode, export packaging manifest + SRT metadata notice
    const blob = new Blob(
      [
        `Output Short: ${clip.filename}\nPath: ${project.folderPath}/${clip.videoPath}\nResolution: ${clip.resolution}\nRange: ${clip.range}\nTitle: ${clip.youtubeTitle}\n\n${clip.youtubeDescription}\n\n${clip.hashtags.join(' ')}`,
      ],
      { type: 'text/plain;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = clip.filename.replace(/\.mp4$/, '_export_info.txt');
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            Rendered Shorts Output
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Saved as <span className="font-mono text-zinc-300">.mp4</span> +{' '}
            <span className="font-mono text-zinc-300">*_thumbnail.jpg</span> in{' '}
            <span className="font-mono text-zinc-300">{project.folderPath}/output/</span>
          </p>
        </div>
        <span className="text-xs text-zinc-400 tabular-nums">
          {project.outputs.length} rendered{' '}
          {project.outputs.length === 1 ? 'short' : 'shorts'}
        </span>
      </div>

      {folderNotice ? (
        <div className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-200">
          Output path: <span className="font-mono text-amber-400">{folderNotice}</span>
        </div>
      ) : null}

      {project.outputs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-12 text-center">
          <Play className="mx-auto h-6 w-6 text-zinc-600 mb-2" />
          <p className="text-sm font-medium text-zinc-300">
            No rendered Shorts in this project yet
          </p>
          <p className="mt-1 text-xs text-zinc-500 mb-4">
            Configure your intro hook, captions, and brand logos in Studio, then click Render Short.
          </p>
          <button
            type="button"
            onClick={onGoToStudio}
            className="rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
          >
            Open Short Builder
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {project.outputs.map((clip) => (
            <article
              key={clip.id}
              className="flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
            >
              <div className="relative aspect-[9/16] max-h-[420px] w-full bg-zinc-950 overflow-hidden">
                <MediaFallbackImage
                  src={clip.thumbnailUrl}
                  alt={`${clip.youtubeTitle} thumbnail`}
                  fallbackLabel="Thumbnail unavailable"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />

                <button
                  type="button"
                  onClick={() => setPlayingClip(clip)}
                  aria-label={`Play preview of '${clip.youtubeTitle}'`}
                  className="absolute inset-0 flex items-center justify-center group"
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-950/85 border border-zinc-700 text-zinc-100 transition-transform group-hover:scale-105">
                    <Play className="h-5 w-5 fill-current ml-0.5" />
                  </span>
                </button>

                <div className="absolute bottom-3 left-3 right-3 pointer-events-none">
                  <div className="text-xs font-semibold text-white line-clamp-2">
                    {clip.hookText}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-zinc-300 tabular-nums">
                    <span>{clip.resolution}</span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.durationSeconds}s</span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.range}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100 line-clamp-2">
                    {clip.youtubeTitle}
                  </h3>
                  <div
                    data-testid="output-clip-filename"
                    className="mt-1 font-mono text-[11px] leading-snug text-amber-400/90 break-all"
                    title={clip.filename}
                  >
                    {clip.filename}
                  </div>
                  <p className="mt-1 text-xs text-zinc-400 line-clamp-2">
                    {clip.youtubeDescription}
                  </p>
                  <div className="mt-2 font-mono text-[11px] text-zinc-500 line-clamp-1">
                    {clip.hashtags.join(' ')}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(`title-${clip.id}`, clip.youtubeTitle)}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                    >
                      {copiedKey === `title-${clip.id}` ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>Copy Title</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(`tags-${clip.id}`, clip.hashtags.join(' '))
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                    >
                      {copiedKey === `tags-${clip.id}` ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>Copy Hashtags</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenFolder(clip)}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>Open Folder</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(clip)}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded bg-zinc-100 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Inline / Modal Video Player */}
      {playingClip ? (
        <div
          className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto overscroll-contain bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="output-player-title"
          onClick={() => setPlayingClip(null)}
        >
          <div
            className="my-auto w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-950 p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3
                id="output-player-title"
                className="text-sm font-semibold text-zinc-100 truncate pr-2"
              >
                {playingClip.youtubeTitle}
              </h3>
              <button
                type="button"
                onClick={() => setPlayingClip(null)}
                aria-label="Close video player"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {playingClip.videoUrl ? (
              <video
                src={playingClip.videoUrl}
                poster={playingClip.thumbnailUrl}
                controls
                autoPlay
                className="aspect-[9/16] w-full rounded bg-black"
              />
            ) : (
              <div className="relative aspect-[9/16] w-full overflow-hidden rounded border border-zinc-800 bg-black">
                <MediaFallbackImage
                  src={playingClip.thumbnailUrl}
                  alt={playingClip.youtubeTitle}
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-t from-black/85 via-transparent to-black/70 p-4">
                  <div className="text-center text-sm font-bold text-white drop-shadow">
                    {playingClip.hookText}
                  </div>
                  <div className="rounded bg-zinc-950/90 border border-zinc-800 p-2.5 text-center">
                    <p className="font-mono text-[11px] text-zinc-300">
                      {playingClip.filename}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      Switch to Local Runner to stream rendered MP4 bytes directly from disk.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
