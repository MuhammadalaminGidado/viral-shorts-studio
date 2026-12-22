import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Play,
  Plus,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AssetItem,
  BackgroundMode,
  LogoPosition,
  ProjectData,
  RenderConfig,
  RenderJob,
  ShortRenderQuality,
  TextStyleConfig,
  TimedOverlay,
} from '../types/studio';
import {
  configToSubtitleTextStyle,
  resolveHookStyle,
  resolveSubtitleStyle,
  textStyleToSubtitlePatch,
} from '../utils/captionStyle';
import {
  buildCliPreviewCommand,
  buildRenderBaseFilename,
  isValidTimeRange,
  nextVersionedFilename,
  parseSrt,
  validateBuildShortPayload,
} from '../utils/timecode';
import {
  extractTranscriptForRange,
  rangesMatch,
} from '../utils/transcriptContext';
import { normalizeUploadedThumbnail } from '../utils/analysisThumbnail';
import { PhonePreview } from './PhonePreview';
import { ProcessProgressBar } from './ProcessProgressBar';
import { TextStyleEditor } from './TextStyleEditor';
import { ThumbnailPreviewModal } from './ThumbnailPreviewModal';

interface GeneratedRangeCaptionsResult {
  srtContent: string;
  title: string;
  description: string;
  hashtags: string[];
  range: string;
  cached?: boolean;
  tokensSaved?: number;
  lineCount: number;
  exactWindowMatched: boolean;
}

interface ShortBuilderTabProps {
  project: ProjectData;
  sharedAssets: AssetItem[];
  initialConfig: RenderConfig;
  activeJob: RenderJob | null;
  isStartingRender: boolean;
  renderError: string | null;
  isGeneratingCaptions?: boolean;
  onGenerateCaptionsForRange?: (opts: {
    range: string;
    clipTitle?: string;
    hookCaption?: string;
    bypassCache?: boolean;
  }) => Promise<GeneratedRangeCaptionsResult>;
  onChangeConfig: (next: RenderConfig) => void;
  onRenderShort: (config: RenderConfig) => void;
  onViewOutputs: () => void;
}

const LOGO_POSITIONS: Array<{ id: LogoPosition; label: string }> = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top-center', label: 'Top Center' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-center', label: 'Bottom Center' },
];

export function ShortBuilderTab({
  project,
  sharedAssets,
  initialConfig,
  activeJob,
  isStartingRender,
  renderError,
  isGeneratingCaptions = false,
  onGenerateCaptionsForRange,
  onChangeConfig,
  onRenderShort,
  onViewOutputs,
}: ShortBuilderTabProps) {
  const [config, setConfig] = useState<RenderConfig>(initialConfig);
  const [activeTextTab, setActiveTextTab] = useState<'caption' | 'subtitles'>('caption');
  const [requestedPhase, setRequestedPhase] = useState<
    { phase: 'thumbnail' | 'intro' | 'clip'; nonce: number } | undefined
  >(undefined);
  const [srtExpanded, setSrtExpanded] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [cliExpanded, setCliExpanded] = useState(false);
  const [selectedPreviewThumb, setSelectedPreviewThumb] = useState<string>('auto');
  const [customThumbnailUrl, setCustomThumbnailUrl] = useState<string | null>(null);
  const [isNormalizingCustomThumb, setIsNormalizingCustomThumb] = useState(false);
  const [thumbnailModalOpen, setThumbnailModalOpen] = useState(false);
  const [rangeCaptionError, setRangeCaptionError] = useState<string | null>(null);
  const [rangeCaptionStatus, setRangeCaptionStatus] = useState<string | null>(null);
  const customThumbInputRef = useRef<HTMLInputElement | null>(null);

  // Sync when parent pushes a new clip/config into Studio
  useEffect(() => {
    setConfig(initialConfig);
  }, [initialConfig]);

  useEffect(() => {
    setSelectedPreviewThumb('auto');
    setCustomThumbnailUrl(null);
    setThumbnailModalOpen(false);
    setRangeCaptionError(null);
    setRangeCaptionStatus(null);
  }, [project.id]);

  const update = (patch: Partial<RenderConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    onChangeConfig(next);
  };

  const resolvedSubStyle = resolveSubtitleStyle(config);
  const resolvedHookStyle = resolveHookStyle(config);

  const updateSubtitleStyle = (patch: Partial<TextStyleConfig>) => {
    // Snapshot current hook style before changing flat subtitle fields so Caption stays independent
    const preservedHook: TextStyleConfig = {
      font: resolvedHookStyle.font,
      fontSize: resolvedHookStyle.fontSize,
      fontWeight: resolvedHookStyle.fontWeight,
      fontItalic: resolvedHookStyle.fontItalic,
      textCase: resolvedHookStyle.textCase,
      textColor: resolvedHookStyle.textColor,
      outlineColor: resolvedHookStyle.outlineColor,
      outlineWidth: resolvedHookStyle.outlineWidth,
      bgStyle: resolvedHookStyle.bgStyle,
      bgColor: resolvedHookStyle.bgColor,
      bgOpacity: resolvedHookStyle.bgOpacity,
      letterSpacing: resolvedHookStyle.letterSpacing,
      alignment: resolvedHookStyle.alignment,
      marginV: resolvedHookStyle.marginV,
      marginX: resolvedHookStyle.marginX,
    };
    update({
      ...textStyleToSubtitlePatch(patch),
      hookStyle: config.hookStyle ? config.hookStyle : preservedHook,
    });
  };

  const updateHookStyle = (patch: Partial<TextStyleConfig>) => {
    const nextHook: TextStyleConfig = {
      font: resolvedHookStyle.font,
      fontSize: resolvedHookStyle.fontSize,
      fontWeight: resolvedHookStyle.fontWeight,
      fontItalic: resolvedHookStyle.fontItalic,
      textCase: resolvedHookStyle.textCase,
      textColor: resolvedHookStyle.textColor,
      outlineColor: resolvedHookStyle.outlineColor,
      outlineWidth: resolvedHookStyle.outlineWidth,
      bgStyle: resolvedHookStyle.bgStyle,
      bgColor: resolvedHookStyle.bgColor,
      bgOpacity: resolvedHookStyle.bgOpacity,
      letterSpacing: resolvedHookStyle.letterSpacing,
      alignment: resolvedHookStyle.alignment,
      marginV: resolvedHookStyle.marginV,
      marginX: resolvedHookStyle.marginX,
      ...patch,
    };
    const nextHookPos =
      patch.alignment !== undefined
        ? patch.alignment <= 3
          ? 'bottom'
          : 'top'
        : config.hookPosition;
    update({
      hookStyle: nextHook,
      hookPosition: nextHookPos,
    });
  };

  const handleCopyHookToSubtitles = () => {
    update({
      ...textStyleToSubtitlePatch({
        font: resolvedHookStyle.font,
        fontSize: resolvedHookStyle.fontSize,
        fontWeight: resolvedHookStyle.fontWeight,
        fontItalic: resolvedHookStyle.fontItalic,
        textCase: resolvedHookStyle.textCase,
        textColor: resolvedHookStyle.textColor,
        outlineColor: resolvedHookStyle.outlineColor,
        outlineWidth: resolvedHookStyle.outlineWidth,
        bgStyle: resolvedHookStyle.bgStyle,
        bgColor: resolvedHookStyle.bgColor,
        bgOpacity: resolvedHookStyle.bgOpacity,
        letterSpacing: resolvedHookStyle.letterSpacing,
        alignment: resolvedHookStyle.alignment,
        marginV: resolvedHookStyle.marginV,
        marginX: resolvedHookStyle.marginX,
      }),
    });
  };

  const handleCopySubtitlesToHook = () => {
    const copied = configToSubtitleTextStyle(config);
    update({
      hookStyle: copied,
      hookPosition: copied.alignment <= 3 ? 'bottom' : 'top',
    });
  };

  const switchTextTab = (tab: 'caption' | 'subtitles') => {
    setActiveTextTab(tab);
    setRequestedPhase((prev) => ({
      phase: tab === 'caption' ? 'thumbnail' : 'clip',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  };

  const showHookCaption = config.showHookCaption !== false;
  const permanentHookCaption = Boolean(config.permanentHookCaption);
  const showSubtitles = config.showSubtitles !== false;
  const validRange = isValidTimeRange(config.range);
  const rangeTranscriptMatch = extractTranscriptForRange(
    project.transcript || '',
    config.range,
    3,
    3000
  );
  const hasRangeMismatch = Boolean(
    config.srtRange &&
      validRange &&
      !rangesMatch(config.srtRange, config.range) &&
      (Boolean(config.youtubeTitle?.trim()) ||
        (showSubtitles && Boolean(config.srtContent.trim())))
  );
  const parsedCueCount = parseSrt(config.srtContent).length;

  const handleGenerateFromSelectedRange = async (bypassCache?: boolean) => {
    if (!onGenerateCaptionsForRange) return;
    if (!validRange) {
      setRangeCaptionError('Enter a valid Clip Range (MM:SS-MM:SS) before generating captions.');
      return;
    }
    if (!project.transcript?.trim()) {
      setRangeCaptionError('Add or transcribe a video transcript in Analysis first.');
      return;
    }
    setRangeCaptionError(null);
    setRangeCaptionStatus(null);
    try {
      const matchedClip = project.analyzedClips.find((c) =>
        rangesMatch(c.range, config.range)
      );
      const result = await onGenerateCaptionsForRange({
        range: config.range.trim(),
        clipTitle: matchedClip?.title,
        hookCaption: matchedClip?.hookCaption,
        bypassCache,
      });
      const cueCount = parseSrt(result.srtContent).length;
      update({
        srtContent: result.srtContent,
        srtRange: result.range,
        showSubtitles: true,
        youtubeTitle: result.title || config.youtubeTitle,
        youtubeDescription: result.description || config.youtubeDescription,
        hashtags:
          result.hashtags && result.hashtags.length > 0 ? result.hashtags : config.hashtags,
      });
      setSrtExpanded(true);
      setRangeCaptionStatus(
        result.cached && result.tokensSaved
          ? `Synced title & ${cueCount} cues for ${result.range} from cache · saved ~${result.tokensSaved.toLocaleString()} tokens`
          : `Synced title & ${cueCount} cues from ${result.range} (${result.lineCount} transcript line${result.lineCount === 1 ? '' : 's'}).`
      );
      setRequestedPhase((prev) => ({
        phase: 'clip',
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    } catch (err) {
      setRangeCaptionError(
        err instanceof Error ? err.message : 'Could not generate captions for this range.'
      );
    }
  };

  const allAssets = [...project.assets, ...sharedAssets];
  const logoAndOverlayAssets = allAssets.filter(
    (a) => a.category === 'logo' || a.category === 'overlay'
  );
  const bgImageAssets = allAssets.filter((a) => a.category === 'bgImage');
  const hookImageAssets = allAssets.filter(
    (a) => a.category === 'hookImage' || a.category === 'bgImage'
  );
  const bgmAssets = allAssets.filter((a) => a.category === 'bgm');
  const imageAssets = allAssets.filter((a) => a.category !== 'bgm');

  const logoAsset = allAssets.find((a) => a.id === config.logoAssetId);
  const hookAsset = allAssets.find((a) => a.id === config.hookImageAssetId);
  const selectedSource =
    project.sources.find((s) => s.id === config.sourceVideoId) ?? project.sources[0];

  const baseSourceThumbnailUrl =
    config.thumbnailUrl || selectedSource?.thumbnailUrl || project.thumbnailUrl;
  const thumbnailOverrideUrl =
    selectedPreviewThumb === 'custom' && customThumbnailUrl
      ? customThumbnailUrl
      : selectedPreviewThumb !== 'auto'
        ? imageAssets.find((a) => a.id === selectedPreviewThumb)?.previewUrl
        : undefined;

  const modalThumbnailUrl =
    thumbnailOverrideUrl ||
    (config.introMode === 'image' && hookAsset?.previewUrl
      ? hookAsset.previewUrl
      : baseSourceThumbnailUrl);

  const handleCustomThumbSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsNormalizingCustomThumb(true);
    void normalizeUploadedThumbnail(file, '9:16')
      .then((normalized) => {
        setCustomThumbnailUrl(normalized.dataUrl);
        setSelectedPreviewThumb('custom');
        update({
          thumbnailUrl: normalized.dataUrl,
          thumbnailSource: 'upload',
        });
      })
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setCustomThumbnailUrl(reader.result);
            setSelectedPreviewThumb('custom');
          }
        };
        reader.readAsDataURL(file);
      })
      .finally(() => {
        setIsNormalizingCustomThumb(false);
      });
  };

  const handleAddTimedOverlay = () => {
    const candidate = logoAndOverlayAssets[0] ?? allAssets[0];
    if (!candidate) return;
    const nextOverlay: TimedOverlay = {
      id: `ov-${Date.now()}`,
      assetId: candidate.id,
      path: candidate.relativePath,
      name: candidate.name,
      previewUrl: candidate.previewUrl,
      start: 5,
      end: 11,
    };
    update({ overlays: [...config.overlays, nextOverlay] });
  };

  const handleUpdateOverlay = (overlayId: string, patch: Partial<TimedOverlay>) => {
    update({
      overlays: config.overlays.map((ov) =>
        ov.id === overlayId ? { ...ov, ...patch } : ov
      ),
    });
  };

  const handleRemoveOverlay = (overlayId: string) => {
    update({
      overlays: config.overlays.filter((ov) => ov.id !== overlayId),
    });
  };

  const handleRenderClick = () => {
    const errors = validateBuildShortPayload(config);
    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }
    setValidationErrors([]);
    onRenderShort(config);
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      {/* Left Panel: Studio Controls (4 non-redundant sections) */}
      <div className="xl:col-span-7 space-y-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 md:p-6">
        {/* 1. Source & Background */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">
              Source & Background
            </h2>
            <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 shrink-0">
              {(['1080p', '2k'] as ShortRenderQuality[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => update({ quality: q })}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    config.quality === q
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {q} ({q === '2k' ? '1440×2560' : '1080×1920'})
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-7">
              <label
                htmlFor="studio-source-select"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Source Video
              </label>
              <select
                id="studio-source-select"
                value={config.sourceVideoId}
                onChange={(e) => {
                  const found = project.sources.find((s) => s.id === e.target.value);
                  update({
                    sourceVideoId: e.target.value,
                    sourcePath: found?.relativePath || '',
                  });
                }}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {project.sources.length === 0 ? (
                  <option value="">No source video downloaded yet</option>
                ) : (
                  project.sources.map((src) => (
                    <option key={src.id} value={src.id}>
                      {src.filename} ({src.resolution})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="sm:col-span-5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="studio-range-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Clip Range (MM:SS-MM:SS)
                </label>
                {onGenerateCaptionsForRange ? (
                  <button
                    type="button"
                    data-testid="range-generate-captions-btn"
                    disabled={isGeneratingCaptions || !validRange || !project.transcript?.trim()}
                    onClick={() => void handleGenerateFromSelectedRange()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 disabled:text-zinc-500 disabled:opacity-60 whitespace-nowrap shrink-0"
                    title="Generate synced subtitles directly from this timestamp range"
                  >
                    {isGeneratingCaptions ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>{isGeneratingCaptions ? 'Generating...' : 'Sync Captions'}</span>
                  </button>
                ) : null}
              </div>
              <input
                id="studio-range-input"
                type="text"
                value={config.range}
                onChange={(e) => {
                  setRangeCaptionStatus(null);
                  const nextRange = e.target.value;
                  const existingBoundRange =
                    config.srtRange ||
                    ((config.srtContent.trim() || config.youtubeTitle?.trim()) &&
                    isValidTimeRange(config.range)
                      ? config.range
                      : undefined);
                  update({
                    range: nextRange,
                    ...(existingBoundRange ? { srtRange: existingBoundRange } : {}),
                  });
                }}
                placeholder="04:12-04:47"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {hasRangeMismatch ? (
            <div
              data-testid="range-mismatch-warning"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200"
            >
              <span>
                Current title & subtitles were generated for{' '}
                <span className="font-mono text-amber-300">{config.srtRange}</span> — regenerate
                for <span className="font-mono text-amber-300">{config.range}</span> to stay in sync.
              </span>
              {onGenerateCaptionsForRange ? (
                <button
                  type="button"
                  disabled={isGeneratingCaptions || !validRange || !project.transcript?.trim()}
                  onClick={() => void handleGenerateFromSelectedRange()}
                  className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Regenerate for Range</span>
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-zinc-300">9:16 Background</span>
            <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 w-48">
              {(['blur', 'solid', 'image'] as BackgroundMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => update({ bgMode: mode })}
                  className={`rounded py-1 text-xs font-medium capitalize transition-colors ${
                    config.bgMode === mode
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {config.bgMode === 'solid' ? (
            <div className="flex items-center gap-2.5 max-w-xs">
              <label htmlFor="studio-bg-color-picker" className="sr-only">
                Solid background color picker
              </label>
              <input
                id="studio-bg-color-picker"
                type="color"
                value={config.bgColor}
                onChange={(e) => update({ bgColor: e.target.value })}
                className="h-9 w-11 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
              />
              <input
                aria-label="Solid background hex color"
                type="text"
                value={config.bgColor}
                onChange={(e) => update({ bgColor: e.target.value })}
                className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          ) : null}

          {config.bgMode === 'image' ? (
            <div className="max-w-sm">
              <label htmlFor="studio-bg-image" className="sr-only">
                Background image asset
              </label>
              <select
                id="studio-bg-image"
                value={config.bgImageAssetId || ''}
                onChange={(e) => {
                  const asset = bgImageAssets.find((a) => a.id === e.target.value);
                  update({
                    bgImageAssetId: asset?.id,
                    bgImagePath: asset?.relativePath,
                  });
                }}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                <option value="">Select background image...</option>
                {bgImageAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-zinc-200">
                  Video Size & Position in Frame
                </div>
                <div className="text-[11px] text-zinc-500">
                  Applies to both the 0–3s intro and the full video over your 9:16 background.
                </div>
              </div>
              {(config.videoScale ?? 100) !== 100 || (config.videoOffsetY ?? 0) !== 0 ? (
                <button
                  type="button"
                  data-testid="video-frame-reset-btn"
                  onClick={() => update({ videoScale: 100, videoOffsetY: 0 })}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Reset Frame
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="studio-video-scale"
                    className="text-[11px] font-medium text-zinc-300"
                  >
                    Video Scale
                  </label>
                  <span
                    data-testid="video-scale-value"
                    className="font-mono text-[11px] text-amber-400 tabular-nums"
                  >
                    {config.videoScale ?? 100}%
                  </span>
                </div>
                <input
                  id="studio-video-scale"
                  data-testid="video-scale-slider"
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  value={config.videoScale ?? 100}
                  onChange={(e) =>
                    update({ videoScale: Number.parseInt(e.target.value, 10) })
                  }
                  className="w-full accent-amber-500"
                />
                <div className="flex items-center gap-1">
                  {[75, 100, 125, 150].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-testid={`video-scale-preset-${preset}`}
                      onClick={() => update({ videoScale: preset })}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] tabular-nums transition-colors ${
                        (config.videoScale ?? 100) === preset
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="studio-video-offset-y"
                    className="text-[11px] font-medium text-zinc-300"
                  >
                    Vertical Position
                  </label>
                  <span
                    data-testid="video-offset-y-value"
                    className="font-mono text-[11px] text-zinc-300 tabular-nums"
                  >
                    {(config.videoOffsetY ?? 0) > 0
                      ? `+${config.videoOffsetY ?? 0}%`
                      : `${config.videoOffsetY ?? 0}%`}
                  </span>
                </div>
                <input
                  id="studio-video-offset-y"
                  data-testid="video-offset-y-slider"
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={config.videoOffsetY ?? 0}
                  onChange={(e) =>
                    update({ videoOffsetY: Number.parseInt(e.target.value, 10) })
                  }
                  className="w-full accent-amber-500"
                />
                <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                  <span>Higher</span>
                  <span>Center</span>
                  <span>Lower</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <hr className="border-zinc-800" />

        {/* 2. Separate Caption & Subtitles Editor */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Caption & Subtitles
              </h3>
              <p className="text-xs text-zinc-400">
                Toggle, style, and keep the caption visible for either the 0–3s intro or the full video.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={showHookCaption}
                data-testid="toggle-hook-caption"
                onClick={() => update({ showHookCaption: !showHookCaption })}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showHookCaption
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {showHookCaption ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>Caption {showHookCaption ? 'On' : 'Off'}</span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showSubtitles}
                data-testid="toggle-subtitles"
                onClick={() => update({ showSubtitles: !showSubtitles })}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showSubtitles
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {showSubtitles ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>Subtitles {showSubtitles ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Text layer editor"
            className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTextTab === 'caption'}
              data-testid="tab-caption-editor"
              onClick={() => switchTextTab('caption')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTextTab === 'caption'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Caption ({permanentHookCaption ? 'Full Video' : '0–3s Hook'}){showHookCaption ? '' : ' · Off'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTextTab === 'subtitles'}
              data-testid="tab-subtitles-editor"
              onClick={() => switchTextTab('subtitles')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTextTab === 'subtitles'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Subtitles (3s+ Dialogue){showSubtitles ? '' : ' · Off'}
            </button>
          </div>

          {activeTextTab === 'caption' ? (
            <div className="space-y-4" role="tabpanel" aria-label="Caption Settings">
              {!showHookCaption ? (
                <p
                  data-testid="hook-caption-off-notice"
                  className="rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-400"
                >
                  Opening caption is turned off and will be omitted from the video and thumbnail.
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Caption Duration
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {permanentHookCaption
                        ? 'Stays on screen for the entire video instead of hiding after 3s.'
                        : 'Shows only during the 0–3s still intro, then disappears.'}
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label="Caption duration"
                    className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 shrink-0"
                  >
                    <button
                      type="button"
                      data-testid="caption-duration-intro"
                      aria-pressed={!permanentHookCaption}
                      onClick={() => update({ permanentHookCaption: false })}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        !permanentHookCaption
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      0–3s Intro
                    </button>
                    <button
                      type="button"
                      data-testid="caption-duration-permanent"
                      aria-pressed={permanentHookCaption}
                      onClick={() => update({ permanentHookCaption: true })}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        permanentHookCaption
                          ? 'bg-amber-500 text-zinc-950 font-semibold'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      Permanent
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-3 rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-300">
                    Still-Image Intro Source
                  </span>
                  <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => update({ introMode: 'timestamp' })}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                        config.introMode === 'timestamp'
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      Frame Timestamp
                    </button>
                    <button
                      type="button"
                      onClick={() => update({ introMode: 'image' })}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                        config.introMode === 'image'
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      Custom Hook Image
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-7">
                    <label
                      htmlFor="studio-hook-text"
                      className="block text-xs font-medium text-zinc-300 mb-1.5"
                    >
                      Opening Caption Text (3–8 words)
                    </label>
                    <input
                      id="studio-hook-text"
                      type="text"
                      value={config.hookText}
                      onChange={(e) => update({ hookText: e.target.value })}
                      placeholder="Why raising $10M broke their product"
                      className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  {config.introMode === 'timestamp' ? (
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="studio-hook-at"
                        className="block text-xs font-medium text-zinc-300 mb-1.5"
                      >
                        hookAt Timestamp
                      </label>
                      <input
                        id="studio-hook-at"
                        type="text"
                        value={config.hookAt}
                        onChange={(e) => update({ hookAt: e.target.value })}
                        placeholder="04:16"
                        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  ) : (
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="studio-hook-image"
                        className="block text-xs font-medium text-zinc-300 mb-1.5"
                      >
                        Custom hookImage
                      </label>
                      <select
                        id="studio-hook-image"
                        value={config.hookImageAssetId || ''}
                        onChange={(e) => {
                          const asset = hookImageAssets.find((a) => a.id === e.target.value);
                          update({
                            hookImageAssetId: asset?.id,
                            hookImagePath: asset?.relativePath,
                          });
                        }}
                        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                      >
                        <option value="">Select hook image...</option>
                        {hookImageAssets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.originalFilename})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <TextStyleEditor
                idPrefix="hook"
                value={resolvedHookStyle}
                onChange={updateHookStyle}
                actionButton={
                  <button
                    type="button"
                    onClick={handleCopyHookToSubtitles}
                    className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap shrink-0"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy to Subtitles</span>
                  </button>
                }
              />
            </div>
          ) : (
            <div className="space-y-4" role="tabpanel" aria-label="Subtitles (3s+ Dialogue)">
              {!showSubtitles ? (
                <p
                  data-testid="subtitles-off-notice"
                  className="rounded-md border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-400"
                >
                  Dialogue subtitles are turned off and will be omitted from the rendered video.
                </p>
              ) : null}

              {onGenerateCaptionsForRange ? (
                <div className="rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-medium text-zinc-200">
                        Generate from Selected Range ({config.range || 'none'})
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        {!project.transcript?.trim()
                          ? 'No transcript saved yet — transcribe or paste a transcript in Analysis first.'
                          : !validRange
                            ? 'Enter a valid MM:SS-MM:SS range above.'
                            : `${rangeTranscriptMatch.lineCount} transcript line${rangeTranscriptMatch.lineCount === 1 ? '' : 's'} matched (${rangeTranscriptMatch.durationSeconds}s clip)${parsedCueCount > 0 ? ` · ${parsedCueCount} current cues` : ''}.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="generate-range-captions-btn"
                      disabled={isGeneratingCaptions || !validRange || !project.transcript?.trim()}
                      onClick={() => void handleGenerateFromSelectedRange(Boolean(rangeCaptionStatus))}
                      className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      {isGeneratingCaptions ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isGeneratingCaptions
                          ? 'Generating...'
                          : config.srtContent.trim()
                            ? 'Regenerate from Range'
                            : 'Generate from Range'}
                      </span>
                    </button>
                  </div>
                  {rangeCaptionStatus ? (
                    <p
                      data-testid="range-captions-status"
                      className="text-[11px] text-emerald-400"
                      role="status"
                    >
                      {rangeCaptionStatus}
                    </p>
                  ) : null}
                  {rangeCaptionError ? (
                    <p
                      data-testid="range-captions-error"
                      className="text-[11px] text-red-400"
                      role="alert"
                    >
                      {rangeCaptionError}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <TextStyleEditor
                idPrefix="sub"
                value={resolvedSubStyle}
                onChange={updateSubtitleStyle}
                actionButton={
                  <button
                    type="button"
                    onClick={handleCopySubtitlesToHook}
                    className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap shrink-0"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy to Caption</span>
                  </button>
                }
              />

              <div className="border-t border-zinc-800/80 pt-3">
                <button
                  type="button"
                  aria-expanded={srtExpanded}
                  onClick={() => setSrtExpanded((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100"
                >
                  <span>Edit Dialogue SRT ({parsedCueCount} cues)</span>
                  {srtExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {srtExpanded ? (
                  <textarea
                    aria-label="Dialogue subtitles SRT"
                    rows={6}
                    value={config.srtContent}
                    onChange={(e) => update({ srtContent: e.target.value })}
                    className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200 focus:border-amber-500 focus:outline-none"
                  />
                ) : null}
              </div>
            </div>
          )}
        </section>

        <hr className="border-zinc-800" />

        {/* 3. Brand & Overlays */}
        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">
            Brand & Overlays
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-6 space-y-3">
              <div>
                <label
                  htmlFor="studio-primary-logo"
                  className="block text-xs font-medium text-zinc-300 mb-1.5"
                >
                  Persistent Primary Logo (--logo)
                </label>
                <select
                  id="studio-primary-logo"
                  value={config.logoAssetId || ''}
                  onChange={(e) => {
                    const found = logoAndOverlayAssets.find(
                      (a) => a.id === e.target.value
                    );
                    update({
                      logoAssetId: found?.id,
                      logoPath: found?.relativePath,
                    });
                  }}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="">No persistent logo</option>
                  {logoAndOverlayAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.scope === 'shared' ? '_shared_assets' : 'project'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex justify-between text-xs text-zinc-400 mb-1">
                  <label htmlFor="studio-logo-width">Width</label>
                  <span className="font-mono tabular-nums">{config.logoWidth}px</span>
                </div>
                <input
                  id="studio-logo-width"
                  type="range"
                  min={100}
                  max={480}
                  step={10}
                  value={config.logoWidth}
                  onChange={(e) =>
                    update({ logoWidth: Number.parseInt(e.target.value, 10) })
                  }
                  className="w-full accent-amber-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs text-zinc-400 mb-1">
                  <label htmlFor="studio-logo-opacity">Opacity</label>
                  <span className="font-mono tabular-nums">
                    {config.logoOpacity.toFixed(2)}
                  </span>
                </div>
                <input
                  id="studio-logo-opacity"
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={config.logoOpacity}
                  onChange={(e) =>
                    update({ logoOpacity: Number.parseFloat(e.target.value) })
                  }
                  className="w-full accent-amber-500"
                />
              </div>
            </div>

            <div className="sm:col-span-6">
              <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                Logo Position Grid
              </span>
              <div className="space-y-1.5 rounded-md border border-zinc-800 bg-zinc-950 p-2">
                <div className="grid grid-cols-3 gap-1.5">
                  {LOGO_POSITIONS.slice(0, 3).map((pos) => {
                    const active = config.logoPos === pos.id;
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => update({ logoPos: pos.id })}
                        className={`rounded px-2 py-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-amber-500 text-zinc-950 font-semibold'
                            : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {pos.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {LOGO_POSITIONS.slice(3).map((pos) => {
                    const active = config.logoPos === pos.id;
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => update({ logoPos: pos.id })}
                        className={`rounded px-2 py-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-amber-500 text-zinc-950 font-semibold'
                            : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {pos.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Repeatable Timed Overlays */}
          <div className="pt-2 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">
                Timed Overlays (--overlay path@START-END)
              </span>
              <button
                type="button"
                onClick={handleAddTimedOverlay}
                disabled={allAssets.length === 0}
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Timed Overlay</span>
              </button>
            </div>

            {config.overlays.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No timed overlays configured. Add sponsor bugs or stat cards to pop in at specific seconds.
              </p>
            ) : (
              <div className="space-y-2">
                {config.overlays.map((ov, idx) => (
                  <div
                    key={ov.id}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center rounded border border-zinc-800 bg-zinc-950 p-2.5"
                  >
                    <div className="sm:col-span-6">
                      <select
                        aria-label={`Timed overlay ${idx + 1} asset`}
                        value={ov.assetId}
                        onChange={(e) => {
                          const found = allAssets.find((a) => a.id === e.target.value);
                          if (!found) return;
                          handleUpdateOverlay(ov.id, {
                            assetId: found.id,
                            path: found.relativePath,
                            name: found.name,
                            previewUrl: found.previewUrl,
                          });
                        }}
                        className="w-full rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                      >
                        {allAssets
                          .filter((a) => a.category !== 'bgm')
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        aria-label={`Timed overlay ${idx + 1} start seconds`}
                        type="number"
                        min={0}
                        step={0.5}
                        value={ov.start}
                        onChange={(e) =>
                          handleUpdateOverlay(ov.id, {
                            start: Number.parseFloat(e.target.value || '0'),
                          })
                        }
                        className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        aria-label={`Timed overlay ${idx + 1} end seconds`}
                        type="number"
                        min={0}
                        step={0.5}
                        value={ov.end}
                        onChange={(e) =>
                          handleUpdateOverlay(ov.id, {
                            end: Number.parseFloat(e.target.value || '0'),
                          })
                        }
                        className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="button"
                        aria-label={`Remove timed overlay ${ov.name}`}
                        onClick={() => handleRemoveOverlay(ov.id)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-zinc-800 text-zinc-400 hover:border-red-500/40 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <hr className="border-zinc-800" />

        {/* 4. Background Music */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-end">
          <div className="sm:col-span-7">
            <label
              htmlFor="studio-bgm-select"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Background Music (--bgm, optional)
            </label>
            <select
              id="studio-bgm-select"
              value={config.bgmAssetId || ''}
              onChange={(e) => {
                const found = bgmAssets.find((a) => a.id === e.target.value);
                update({
                  bgmAssetId: found?.id,
                  bgmPath: found?.relativePath,
                });
              }}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="">No background music</option>
              {bgmAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.originalFilename})
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-5">
            <div className="flex justify-between text-xs text-zinc-400 mb-1.5">
              <label htmlFor="studio-bgm-db">BGM Gain (--bgm-db)</label>
              <span className="font-mono tabular-nums">{config.bgmDb} dB</span>
            </div>
            <input
              id="studio-bgm-db"
              type="range"
              min={-36}
              max={-6}
              step={1}
              value={config.bgmDb}
              disabled={!config.bgmAssetId}
              onChange={(e) =>
                update({ bgmDb: Number.parseInt(e.target.value, 10) })
              }
              className="w-full accent-amber-500 disabled:opacity-40"
            />
          </div>
        </section>

        {/* Collapsible CLI payload inspection */}
        <div className="border-t border-zinc-800 pt-3">
          <button
            type="button"
            aria-expanded={cliExpanded}
            onClick={() => setCliExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Inspect build_short.py Arguments</span>
            {cliExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          {cliExpanded ? (
            <pre className="mt-2.5 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
              {buildCliPreviewCommand(project.slug, config)}
            </pre>
          ) : null}
        </div>
      </div>

      {/* Right Panel: Preview Before Render & Render Action */}
      <div className="xl:col-span-5 xl:sticky xl:top-0 xl:max-h-[calc(100vh-5.5rem)] xl:overflow-y-auto xl:overscroll-y-contain space-y-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-100">
            Preview Before Render
          </h3>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] text-zinc-400">
              {config.quality === '2k' ? '1440×2560' : '1080×1920'}
            </span>
            <button
              type="button"
              onClick={() => setThumbnailModalOpen(true)}
              aria-label="Expand preview"
              data-testid="studio-expand-preview-btn"
              className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Expand</span>
            </button>
          </div>
        </div>

        <PhonePreview
          config={config}
          sourceThumbnailUrl={baseSourceThumbnailUrl}
          thumbnailOverrideUrl={thumbnailOverrideUrl}
          previewTitle={config.youtubeTitle || project.title}
          channelName={`@${project.slug.replace(/-/g, '')}`}
          allAssets={allAssets}
          requestedPhase={requestedPhase}
          isThumbnailLoading={isNormalizingCustomThumb}
          thumbnailLoadingLabel="Preparing 1080×1920 JPEG..."
        />

        {/* Preview Still Thumbnail Picker (no duplicate Expand/Preview button) */}
        <div className="rounded-md border border-zinc-800 bg-zinc-950/80 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="studio-preview-thumbnail-select"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-300"
            >
              <ImageIcon className="h-3.5 w-3.5 text-amber-400" />
              <span>Preview Still Thumbnail</span>
            </label>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={customThumbInputRef}
                type="file"
                accept="image/*"
                onChange={handleCustomThumbSelect}
                className="sr-only"
                aria-label="Upload custom still thumbnail"
              />
              <button
                type="button"
                onClick={() => customThumbInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3 w-3" />
                <span>Upload Still</span>
              </button>
            </div>
          </div>
          <select
            id="studio-preview-thumbnail-select"
            value={selectedPreviewThumb}
            onChange={(e) => setSelectedPreviewThumb(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
          >
            <option value="auto">
              Auto (
              {config.introMode === 'image' && hookAsset
                ? hookAsset.name
                : selectedSource?.filename || 'Project thumbnail'}
              )
            </option>
            {customThumbnailUrl ? (
              <option value="custom">Uploaded custom still image</option>
            ) : null}
            {imageAssets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.name} ({asset.category})
              </option>
            ))}
          </select>
        </div>

        {(validationErrors.length > 0 || renderError) ? (
          <div
            role="alert"
            className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300 space-y-1"
          >
            {renderError ? <p>{renderError}</p> : null}
            {validationErrors.map((err) => (
              <p key={err}>{err}</p>
            ))}
          </div>
        ) : null}

        {/* Editable YouTube Shorts Title bound to this Short */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="studio-youtube-title"
              className="text-[11px] font-medium text-zinc-300"
            >
              YouTube Shorts Title
            </label>
            <span
              className={`font-mono text-[10px] tabular-nums ${
                (config.youtubeTitle || '').length > 60 ? 'text-red-400' : 'text-zinc-500'
              }`}
            >
              {(config.youtubeTitle || '').length}/60
            </span>
          </div>
          <input
            id="studio-youtube-title"
            data-testid="studio-youtube-title-input"
            type="text"
            value={config.youtubeTitle}
            onChange={(e) => update({ youtubeTitle: e.target.value })}
            placeholder="Title matched to selected clip range"
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div
          data-testid="next-output-filename"
          className="flex items-start justify-between gap-2 text-[11px] text-zinc-400"
        >
          <span className="shrink-0">Next file</span>
          <span className="font-mono text-zinc-200 text-right break-all">
            {nextVersionedFilename(
              buildRenderBaseFilename(config),
              project.outputs.map((o) => o.filename)
            )}
          </span>
        </div>

        <button
          type="button"
          disabled={isStartingRender || activeJob?.status === 'running'}
          onClick={handleRenderClick}
          className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-amber-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
        >
          <Play className="h-4 w-4 fill-current" />
          <span>
            {activeJob?.status === 'running'
              ? `Rendering (${activeJob.progress}%)...`
              : isStartingRender
                ? 'Queuing Render...'
                : 'Render Short'}
          </span>
        </button>

        {isStartingRender &&
        (!activeJob || activeJob.status === 'completed' || activeJob.status === 'failed') ? (
          <ProcessProgressBar
            compact
            label="Queuing 9:16 Short render"
            stages={[
              { at: 0, label: 'Writing .srt captions & sending build_short.py config...' },
            ]}
          />
        ) : null}

        {activeJob ? (
          <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-200 truncate">{activeJob.stage}</span>
              <span className="font-mono text-zinc-400 tabular-nums shrink-0 ml-2">
                {activeJob.progress}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className={`h-full transition-all duration-300 ${
                  activeJob.status === 'failed'
                    ? 'bg-red-500'
                    : activeJob.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                }`}
                style={{ width: `${activeJob.progress}%` }}
              />
            </div>

            {activeJob.status === 'completed' ? (
              <div className="flex items-center justify-between pt-1">
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Saved to {project.slug}/output/</span>
                </span>
                <button
                  type="button"
                  onClick={onViewOutputs}
                  className="text-xs font-semibold text-amber-400 hover:text-amber-300"
                >
                  Open Outputs
                </button>
              </div>
            ) : null}

            <div className="border-t border-zinc-800/80 pt-2">
              <button
                type="button"
                aria-expanded={logsExpanded}
                onClick={() => setLogsExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
              >
                <span>Render Status Log ({activeJob.logs.length})</span>
                {logsExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>

              {logsExpanded ? (
                <div className="mt-2 max-h-36 overflow-y-auto rounded bg-zinc-900 p-2 font-mono text-[11px] text-zinc-400 space-y-1">
                  {activeJob.logs.map((line, i) => (
                    <div key={`${activeJob.id}-log-${i}`}>{line}</div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <ThumbnailPreviewModal
        isOpen={thumbnailModalOpen}
        onClose={() => setThumbnailModalOpen(false)}
        title={config.youtubeTitle || project.title}
        subtitle={selectedSource?.filename}
        imageUrl={modalThumbnailUrl}
        initialAspect="9:16"
        isLoading={isNormalizingCustomThumb}
        loadingLabel="Preparing 1080×1920 JPEG..."
        currentTimestamp={config.thumbnailTimestamp}
        thumbnailSource={config.thumbnailSource}
        onUploadThumbnail={(file, aspect) => {
          setIsNormalizingCustomThumb(true);
          void normalizeUploadedThumbnail(file, aspect)
            .then((normalized) => {
              setCustomThumbnailUrl(normalized.dataUrl);
              setSelectedPreviewThumb('custom');
              update({
                thumbnailUrl: normalized.dataUrl,
                thumbnailSource: 'upload',
              });
            })
            .finally(() => {
              setIsNormalizingCustomThumb(false);
            });
        }}
        metadata={[
          config.quality === '2k' ? '1440×2560' : '1080×1920',
          config.range,
          config.thumbnailSource === 'upload'
            ? 'Custom Upload'
            : config.introMode === 'image'
              ? 'Image Intro'
              : 'Clip Start Frame',
        ]}
        pathLabel={config.thumbnailPath || `${project.slug}/output/`}
        durationLabel={config.range}
        hookText={showHookCaption ? config.hookText : undefined}
        hookPosition={resolvedHookStyle.alignment <= 3 ? 'bottom' : 'top'}
        hookStyle={resolvedHookStyle}
        channelLogoUrl={logoAsset?.previewUrl}
        channelName={`@${project.slug.replace(/-/g, '')}`}
      />
    </div>
  );
}
