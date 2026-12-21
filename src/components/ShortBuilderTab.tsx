import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Maximize2,
  Play,
  Plus,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AssetItem,
  BackgroundMode,
  CaptionBgStyle,
  CaptionFontWeight,
  HookPosition,
  LogoPosition,
  ProjectData,
  RenderConfig,
  RenderJob,
  ShortRenderQuality,
  TextCaseMode,
  TimedOverlay,
} from '../types/studio';
import {
  CAPTION_ALIGNMENT_GRID,
  CAPTION_STYLE_PRESETS,
  STUDIO_FONT_CATALOG,
  TEXT_COLOR_SWATCHES,
  TEXT_POSITION_PRESETS,
  getMaxBgCaptionMargin,
  resolveCaptionStyle,
} from '../utils/captionStyle';
import {
  buildCliPreviewCommand,
  buildRenderBaseFilename,
  nextVersionedFilename,
  validateBuildShortPayload,
} from '../utils/timecode';
import { PhonePreview } from './PhonePreview';
import { ProcessProgressBar } from './ProcessProgressBar';
import { ThumbnailPreviewModal } from './ThumbnailPreviewModal';

interface ShortBuilderTabProps {
  project: ProjectData;
  sharedAssets: AssetItem[];
  initialConfig: RenderConfig;
  activeJob: RenderJob | null;
  isStartingRender: boolean;
  renderError: string | null;
  onChangeConfig: (next: RenderConfig) => void;
  onRenderShort: (config: RenderConfig) => void;
  onViewOutputs: () => void;
}

const FONT_CATEGORIES = [
  'Impact & Display',
  'Modern Sans',
  'Editorial Serif',
  'Monospace',
] as const;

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
  onChangeConfig,
  onRenderShort,
  onViewOutputs,
}: ShortBuilderTabProps) {
  const [config, setConfig] = useState<RenderConfig>(initialConfig);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [cliExpanded, setCliExpanded] = useState(false);
  const [selectedPreviewThumb, setSelectedPreviewThumb] = useState<string>('auto');
  const [customThumbnailUrl, setCustomThumbnailUrl] = useState<string | null>(null);
  const [thumbnailModalOpen, setThumbnailModalOpen] = useState(false);
  const customThumbInputRef = useRef<HTMLInputElement | null>(null);

  // Sync when parent pushes a new clip/config into Studio
  useEffect(() => {
    setConfig(initialConfig);
  }, [initialConfig]);

  useEffect(() => {
    setSelectedPreviewThumb('auto');
    setCustomThumbnailUrl(null);
    setThumbnailModalOpen(false);
  }, [project.id]);

  const update = (patch: Partial<RenderConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    onChangeConfig(next);
  };

  const resolvedStyle = resolveCaptionStyle(config);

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
    project.sources.find((s) => s.id === config.sourceVideoId) ??
    project.sources[0];

  const baseSourceThumbnailUrl =
    selectedSource?.thumbnailUrl ?? project.thumbnailUrl;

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
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomThumbnailUrl(reader.result);
        setSelectedPreviewThumb('custom');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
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

  const handleUpdateOverlay = (
    overlayId: string,
    patch: Partial<TimedOverlay>
  ) => {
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
      {/* Left Panel: Studio Controls */}
      <div className="xl:col-span-7 space-y-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 md:p-6">
        {/* 1. Source & Output Resolution */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">
              Source & Canvas Geometry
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
              <label
                htmlFor="studio-range-input"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Clip Range (MM:SS-MM:SS)
              </label>
              <input
                id="studio-range-input"
                type="text"
                value={config.range}
                onChange={(e) => update({ range: e.target.value })}
                placeholder="04:12-04:47"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>
        </section>

        <hr className="border-zinc-800" />

        {/* 2. Still-Image Intro (0.0s - 3.0s) */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Still-Image Intro (0.0s–3.0s)
              </h3>
              <p className="text-xs text-zinc-400">
                No AI voiceover — burns opening hook over still frame with tension riser & bass hit.
              </p>
            </div>
            <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => update({ introMode: 'timestamp' })}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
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
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  config.introMode === 'image'
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Custom Hook Image
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-7">
              <label
                htmlFor="studio-hook-text"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Opening Hook Text (3–8 words)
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
        </section>

        <hr className="border-zinc-800" />

        {/* 3. 9:16 Background */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">9:16 Background</h3>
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
        </section>

        <hr className="border-zinc-800" />

        {/* 4. Typography & Text Customization */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Typography & Text Style
              </h3>
              <p className="text-xs text-zinc-400">
                Applies across burned captions and the 3.0s still intro hook.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CAPTION_STYLE_PRESETS.map((preset) => {
                const isActive =
                  resolvedStyle.font === preset.patch.font &&
                  resolvedStyle.textColor.toUpperCase() ===
                    (preset.patch.textColor ?? '').toUpperCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => update(preset.patch)}
                    className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <label
                htmlFor="studio-caption-font"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Font Family ({STUDIO_FONT_CATALOG.length} styles)
              </label>
              <select
                id="studio-caption-font"
                value={resolvedStyle.font}
                onChange={(e) => update({ font: e.target.value })}
                style={{ fontFamily: resolvedStyle.cssFontFamily }}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {FONT_CATEGORIES.map((category) => (
                  <optgroup key={category} label={category}>
                    {STUDIO_FONT_CATALOG.filter((f) => f.category === category).map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="studio-caption-size"
                className="block text-xs font-medium text-zinc-300 mb-1.5 whitespace-nowrap"
              >
                Font Size (px)
              </label>
              <input
                id="studio-caption-size"
                type="number"
                min={24}
                max={120}
                value={resolvedStyle.fontSize}
                onChange={(e) =>
                  update({ fontSize: Number.parseInt(e.target.value || '64', 10) })
                }
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 tabular-nums focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <div className="flex justify-between text-xs font-medium text-zinc-300 mb-1.5">
                <label htmlFor="studio-letter-spacing">Tracking</label>
                <span className="font-mono text-zinc-400 tabular-nums">
                  {resolvedStyle.letterSpacing}px
                </span>
              </div>
              <input
                id="studio-letter-spacing"
                type="range"
                min={-2}
                max={10}
                step={1}
                value={resolvedStyle.letterSpacing}
                onChange={(e) =>
                  update({ letterSpacing: Number.parseInt(e.target.value, 10) })
                }
                className="mt-2 w-full accent-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
            <div className="sm:col-span-5">
              <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                Weight & Style
              </span>
              <div className="flex items-center gap-1.5">
                <div className="grid grid-cols-3 flex-1 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                  {(['normal', 'bold', 'black'] as CaptionFontWeight[]).map((weight) => (
                    <button
                      key={weight}
                      type="button"
                      onClick={() => update({ fontWeight: weight })}
                      className={`rounded py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                        resolvedStyle.fontWeight === weight
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {weight}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-pressed={resolvedStyle.fontItalic}
                  onClick={() => update({ fontItalic: !resolvedStyle.fontItalic })}
                  className={`rounded-md border px-3 py-1.5 text-xs font-semibold italic transition-colors whitespace-nowrap shrink-0 ${
                    resolvedStyle.fontItalic
                      ? 'border-amber-500 bg-amber-500 text-zinc-950'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  Italic
                </button>
              </div>
            </div>

            <div className="sm:col-span-7">
              <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                Text Casing
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {(
                  [
                    { id: 'normal', label: 'As Typed' },
                    { id: 'uppercase', label: 'UPPERCASE' },
                    { id: 'lowercase', label: 'lowercase' },
                  ] as Array<{ id: TextCaseMode; label: string }>
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => update({ textCase: c.id })}
                    className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      resolvedStyle.textCase === c.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            {/* Text Color */}
            <div className="sm:col-span-6 space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="studio-text-color-hex"
                  className="text-xs font-medium text-zinc-300"
                >
                  Text Color
                </label>
                <div className="flex items-center gap-1.5">
                  {TEXT_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={`Set text color ${swatch.label}`}
                      onClick={() => update({ textColor: swatch.hex })}
                      className={`h-5 w-5 rounded border transition-transform ${
                        resolvedStyle.textColor.toUpperCase() === swatch.hex
                          ? 'border-amber-400 scale-110'
                          : 'border-zinc-700 hover:border-zinc-500'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="studio-text-color-picker" className="sr-only">
                  Caption text color picker
                </label>
                <input
                  id="studio-text-color-picker"
                  type="color"
                  value={resolvedStyle.textColor}
                  onChange={(e) => update({ textColor: e.target.value.toUpperCase() })}
                  className="h-9 w-11 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
                />
                <input
                  id="studio-text-color-hex"
                  type="text"
                  value={config.textColor ?? resolvedStyle.textColor}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Outline Color & Thickness */}
            <div className="sm:col-span-6 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="studio-outline-color-hex"
                  className="font-medium text-zinc-300"
                >
                  Stroke / Outline
                </label>
                <span className="font-mono text-zinc-400 tabular-nums">
                  {resolvedStyle.outlineWidth}px
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="studio-outline-color-picker" className="sr-only">
                  Caption outline color picker
                </label>
                <input
                  id="studio-outline-color-picker"
                  type="color"
                  value={resolvedStyle.outlineColor}
                  onChange={(e) => update({ outlineColor: e.target.value.toUpperCase() })}
                  className="h-9 w-11 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
                />
                <input
                  id="studio-outline-color-hex"
                  type="text"
                  value={config.outlineColor ?? resolvedStyle.outlineColor}
                  onChange={(e) => update({ outlineColor: e.target.value })}
                  className="w-24 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
                <input
                  aria-label="Outline stroke width"
                  type="range"
                  min={0}
                  max={8}
                  step={1}
                  value={resolvedStyle.outlineWidth}
                  onChange={(e) =>
                    update({ outlineWidth: Number.parseInt(e.target.value, 10) })
                  }
                  className="flex-1 accent-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Caption Backdrop Style */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
            <div className="sm:col-span-5">
              <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                Text Backdrop
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {(
                  [
                    { id: 'none', label: 'None' },
                    { id: 'shadow', label: 'Shadow' },
                    { id: 'box', label: 'Box' },
                  ] as Array<{ id: CaptionBgStyle; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => update({ captionBgStyle: mode.id })}
                    className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      resolvedStyle.captionBgStyle === mode.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {resolvedStyle.captionBgStyle === 'box' ? (
              <div className="sm:col-span-7 flex items-center gap-2.5">
                <label htmlFor="studio-caption-bg-color" className="sr-only">
                  Caption box background color
                </label>
                <input
                  id="studio-caption-bg-color"
                  type="color"
                  value={resolvedStyle.captionBgColor}
                  onChange={(e) =>
                    update({ captionBgColor: e.target.value.toUpperCase() })
                  }
                  className="h-9 w-11 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
                />
                <div className="flex-1">
                  <div className="flex justify-between text-xs text-zinc-400 mb-1">
                    <label htmlFor="studio-caption-bg-opacity">Box Opacity</label>
                    <span className="font-mono tabular-nums">
                      {Math.round(resolvedStyle.captionBgOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    id="studio-caption-bg-opacity"
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={resolvedStyle.captionBgOpacity}
                    onChange={(e) =>
                      update({ captionBgOpacity: Number.parseFloat(e.target.value) })
                    }
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>
            ) : (
              <div className="sm:col-span-7 text-xs text-zinc-500 pb-2">
                {resolvedStyle.captionBgStyle === 'shadow'
                  ? 'Renders sharp text stroke with a soft drop shadow.'
                  : 'Clean text with stroke only — no background box or shadow.'}
              </div>
            )}
          </div>
        </section>

        <hr className="border-zinc-800" />

        {/* 5. Text Positioning */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Text Positioning (Top & Bottom Background Only)
              </h3>
              <p className="text-xs text-zinc-400">
                Captions stay strictly inside the top or bottom background band — never over the 16:9 video content.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-400 whitespace-nowrap">
                Intro Hook
              </span>
              <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'top', label: 'Top BG' },
                    { id: 'bottom', label: 'Bottom BG' },
                  ] as Array<{ id: HookPosition; label: string }>
                ).map((hp) => (
                  <button
                    key={hp.id}
                    type="button"
                    onClick={() => update({ hookPosition: hp.id })}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      resolvedStyle.hookPosition === hp.id
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {hp.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-start">
            {/* Top / Bottom Background Anchor Grid (never overlaps 16:9 content) */}
            <div className="sm:col-span-5">
              <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                Caption Anchor Grid (Alignment={resolvedStyle.captionAlignment})
              </span>
              <div
                data-testid="caption-alignment-grid"
                className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950 p-2"
              >
                <div>
                  <span className="block text-[10px] font-mono text-zinc-500 mb-1">
                    Top BG (above video)
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CAPTION_ALIGNMENT_GRID.filter((c) => c.band === 'top').map((cell) => {
                      const active = resolvedStyle.captionAlignment === cell.alignment;
                      return (
                        <button
                          key={cell.alignment}
                          type="button"
                          aria-label={cell.ariaLabel}
                          aria-pressed={active}
                          onClick={() => update({ captionAlignment: cell.alignment })}
                          className={`rounded py-2 text-xs font-mono transition-colors ${
                            active
                              ? 'bg-amber-500 text-zinc-950 font-semibold'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          {cell.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-center rounded border border-dashed border-zinc-800 bg-zinc-900/40 py-1.5 text-[10px] font-mono text-zinc-500">
                  16:9 Video Content (No Captions)
                </div>
                <div>
                  <span className="block text-[10px] font-mono text-zinc-500 mb-1">
                    Bottom BG (below video)
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CAPTION_ALIGNMENT_GRID.filter((c) => c.band === 'bottom').map((cell) => {
                      const active = resolvedStyle.captionAlignment === cell.alignment;
                      return (
                        <button
                          key={cell.alignment}
                          type="button"
                          aria-label={cell.ariaLabel}
                          aria-pressed={active}
                          onClick={() => update({ captionAlignment: cell.alignment })}
                          className={`rounded py-2 text-xs font-mono transition-colors ${
                            active
                              ? 'bg-amber-500 text-zinc-950 font-semibold'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          {cell.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Safe Zone Presets + Vertical/Horizontal Margin Sliders */}
            <div className="sm:col-span-7 space-y-3">
              <div>
                <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Background Band Presets
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {TEXT_POSITION_PRESETS.map((preset) => {
                    const active =
                      resolvedStyle.captionAlignment === preset.alignment &&
                      Math.abs(resolvedStyle.captionMarginTop - preset.marginV) <= 20;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          update({
                            captionAlignment: preset.alignment,
                            captionMarginTop: preset.marginV,
                            captionMarginX: preset.marginX,
                          })
                        }
                        className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs text-zinc-300 mb-1">
                  <label htmlFor="studio-caption-margin">
                    {resolvedStyle.captionAlignment >= 7
                      ? 'Top BG Edge Margin'
                      : 'Bottom BG Edge Margin'}
                  </label>
                  <span className="font-mono text-zinc-400 tabular-nums">
                    {resolvedStyle.captionMarginTop}px / {getMaxBgCaptionMargin(resolvedStyle.fontSize)}px max
                  </span>
                </div>
                <input
                  id="studio-caption-margin"
                  type="range"
                  min={24}
                  max={getMaxBgCaptionMargin(resolvedStyle.fontSize)}
                  step={10}
                  value={resolvedStyle.captionMarginTop}
                  onChange={(e) =>
                    update({
                      captionMarginTop: Number.parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full accent-amber-500"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Clamped inside the top or bottom background band so captions never cover the video.
                </p>
              </div>

              <div>
                <div className="flex justify-between text-xs text-zinc-300 mb-1">
                  <label htmlFor="studio-caption-margin-x">
                    Horizontal Safe Inset (L/R)
                  </label>
                  <span className="font-mono text-zinc-400 tabular-nums">
                    {resolvedStyle.captionMarginX}px
                  </span>
                </div>
                <input
                  id="studio-caption-margin-x"
                  type="range"
                  min={16}
                  max={260}
                  step={8}
                  value={resolvedStyle.captionMarginX}
                  onChange={(e) =>
                    update({
                      captionMarginX: Number.parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full accent-amber-500"
                />
              </div>
            </div>
          </div>
        </section>

        <hr className="border-zinc-800" />

        {/* 4. Brand & Logo Assets (--logo & repeatable --overlay) */}
        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">
            Brand & Logo Assets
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
                <span>Add Timed Logo / Overlay</span>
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

        {/* 5. Optional BGM (--bgm & --bgm-db) */}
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
      <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-100">
            Preview Before Render
          </h3>
          <span className="font-mono text-[11px] text-zinc-400">
            {config.quality === '2k' ? '1440×2560' : '1080×1920'}
          </span>
        </div>

        <PhonePreview
          config={config}
          sourceThumbnailUrl={baseSourceThumbnailUrl}
          thumbnailOverrideUrl={thumbnailOverrideUrl}
          previewTitle={config.youtubeTitle || project.title}
          channelName={`@${project.slug.replace(/-/g, '')}`}
          allAssets={allAssets}
          onExpandThumbnail={() => setThumbnailModalOpen(true)}
        />

        {/* Preview Still Thumbnail Picker */}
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
              <button
                type="button"
                onClick={() => setThumbnailModalOpen(true)}
                className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap shrink-0"
              >
                <Maximize2 className="h-3 w-3" />
                <span>Preview</span>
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
              Auto ({config.introMode === 'image' && hookAsset ? hookAsset.name : selectedSource?.filename || 'Project thumbnail'})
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

        {isStartingRender && (!activeJob || activeJob.status === 'completed' || activeJob.status === 'failed') ? (
          <ProcessProgressBar
            compact
            label="Queuing 9:16 Short render"
            stages={[
              { at: 0, label: 'Writing .srt captions & sending build_short.py config...' },
            ]}
          />
        ) : null}

        {/* Render Progress & Collapsible Status Log Drawer */}
        {activeJob ? (
          <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-200 truncate">
                {activeJob.stage}
              </span>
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
        metadata={[
          config.quality === '2k' ? '1440×2560' : '1080×1920',
          config.range,
          config.introMode === 'image' ? 'Image Intro' : 'Source Frame',
        ]}
        pathLabel={`${project.slug}/output/`}
        durationLabel={config.range}
        hookText={config.hookText}
        hookPosition={
          resolvedStyle.hookPosition === 'bottom' ||
          (resolvedStyle.hookPosition === 'auto' && resolvedStyle.captionAlignment <= 3)
            ? 'bottom'
            : 'top'
        }
        channelLogoUrl={logoAsset?.previewUrl}
        channelName={`@${project.slug.replace(/-/g, '')}`}
      />
    </div>
  );
}
