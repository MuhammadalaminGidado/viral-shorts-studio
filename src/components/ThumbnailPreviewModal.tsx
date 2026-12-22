import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  Bookmark,
  Clock,
  Download,
  Heart,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageCircle,
  RotateCcw,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import type { ThumbnailSource } from '../types/studio';
import {
  THUMBNAIL_DIMENSIONS,
  parseThumbnailTimestampInput,
} from '../utils/analysisThumbnail';
import {
  applyTextCase,
  getHorizontalAlignFromAss,
  getVerticalZoneFromAss,
  hexWithAlphaRgba,
  type ResolvedTextStyle,
} from '../utils/captionStyle';
import { formatSecondsToTimecode } from '../utils/timecode';
import { MediaFallbackImage } from './MediaFallbackImage';

export type ThumbnailAspect = '16:9' | '9:16';

export interface ThumbnailPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  imageUrl?: string;
  initialAspect?: ThumbnailAspect;
  allowAspectToggle?: boolean;
  metadata?: string[];
  pathLabel?: string;
  durationLabel?: string;
  hookText?: string;
  tagline?: string;
  hookPosition?: 'top' | 'bottom';
  hookStyle?: ResolvedTextStyle;
  channelLogoUrl?: string;
  channelName?: string;
  actions?: ReactNode;
  isLoading?: boolean;
  loadingLabel?: string;
  currentTimestamp?: number;
  defaultStartTimestamp?: number;
  thumbnailSource?: ThumbnailSource;
  overrideError?: string | null;
  onCaptureTimestamp?: (timestampSeconds: number, aspect: ThumbnailAspect) => Promise<void> | void;
  onUploadThumbnail?: (file: File, aspect: ThumbnailAspect) => Promise<void> | void;
  onResetToStart?: (aspect: ThumbnailAspect) => Promise<void> | void;
}

export function ThumbnailPreviewModal({
  isOpen,
  onClose,
  title,
  subtitle,
  imageUrl,
  initialAspect = '16:9',
  allowAspectToggle = true,
  metadata = [],
  pathLabel,
  durationLabel,
  hookText,
  tagline,
  hookPosition = 'top',
  hookStyle,
  channelLogoUrl,
  channelName = '@channel',
  actions,
  isLoading = false,
  loadingLabel,
  currentTimestamp,
  defaultStartTimestamp,
  thumbnailSource,
  overrideError,
  onCaptureTimestamp,
  onUploadThumbnail,
  onResetToStart,
}: ThumbnailPreviewModalProps) {
  const [aspect, setAspect] = useState<ThumbnailAspect>(initialAspect);
  const [showShortsOverlay, setShowShortsOverlay] = useState(
    initialAspect === '9:16' || Boolean(tagline)
  );
  const [timestampInput, setTimestampInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setAspect(initialAspect);
      setShowShortsOverlay(initialAspect === '9:16' || Boolean(tagline));
      setInputError(null);
      const initialTs = currentTimestamp ?? defaultStartTimestamp;
      setTimestampInput(
        initialTs != null && Number.isFinite(initialTs)
          ? formatSecondsToTimecode(initialTs)
          : ''
      );
    }
  }, [isOpen, initialAspect, tagline, currentTimestamp, defaultStartTimestamp]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isVertical = aspect === '9:16';

  const handleDownloadStill = () => {
    if (!imageUrl) return;
    const safeName = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const link = document.createElement('a');
    link.href = imageUrl;
    link.download = `${safeName || 'video-thumbnail'}-preview.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const targetDims = THUMBNAIL_DIMENSIONS[aspect];
  const hasOverrideControls = Boolean(
    onCaptureTimestamp || onUploadThumbnail || onResetToStart
  );
  const displayedError = inputError || overrideError || null;

  const handleCaptureSubmit = () => {
    if (!onCaptureTimestamp) return;
    const parsed = parseThumbnailTimestampInput(timestampInput);
    if (parsed === null) {
      setInputError('Enter a valid timestamp (e.g. 00:18 or 18.5).');
      return;
    }
    setInputError(null);
    void onCaptureTimestamp(parsed, aspect);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadThumbnail) return;
    if (!file.type.startsWith('image/')) {
      setInputError('Select a valid image file (JPEG, PNG, or WebP).');
      return;
    }
    setInputError(null);
    void onUploadThumbnail(file, aspect);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto overscroll-contain bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Thumbnail preview: ${title}`}
      data-testid="thumbnail-preview-modal"
      onClick={onClose}
    >
      <div
        className={`relative my-auto w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl ${
          isVertical ? 'max-w-lg' : 'max-w-3xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <ImageIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span className="font-medium text-zinc-300">Still Thumbnail Preview</span>
              {subtitle ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-mono text-[11px]">{subtitle}</span>
                </>
              ) : null}
            </div>
            <h3 className="mt-0.5 text-sm font-semibold text-zinc-100 truncate">
              {title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close thumbnail preview"
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/70 bg-zinc-900/40 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {allowAspectToggle ? (
              <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
                {(['16:9', '9:16'] as ThumbnailAspect[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setAspect(opt)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      aspect === opt
                        ? 'bg-amber-500 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {opt === '9:16' ? '9:16 Short' : '16:9 Source'}
                  </button>
                ))}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setShowShortsOverlay((v) => !v)}
              aria-pressed={showShortsOverlay}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                showShortsOverlay
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Layers className="h-3 w-3" />
              <span>{isVertical ? 'Shorts Safe Zone' : 'Feed Metadata'}</span>
            </button>

            <span
              data-testid="thumbnail-modal-dimensions"
              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-[10px] text-zinc-400 tabular-nums"
            >
              {targetDims.width}×{targetDims.height} JPEG
            </span>
          </div>

          {imageUrl ? (
            <button
              type="button"
              onClick={handleDownloadStill}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3 w-3" />
              <span>Download Still</span>
            </button>
          ) : null}
        </div>

        {/* Override Controls (Custom Timestamp / Upload / Reset to Clip Start) */}
        {hasOverrideControls ? (
          <div className="border-b border-zinc-800/70 bg-zinc-950/80 px-5 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {onCaptureTimestamp ? (
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="thumb-custom-timestamp"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 shrink-0"
                  >
                    <Clock className="h-3 w-3 text-amber-400" />
                    <span>Timestamp</span>
                  </label>
                  <input
                    id="thumb-custom-timestamp"
                    data-testid="thumbnail-timestamp-input"
                    type="text"
                    value={timestampInput}
                    onChange={(e) => {
                      setTimestampInput(e.target.value);
                      if (inputError) setInputError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCaptureSubmit();
                      }
                    }}
                    placeholder="00:12"
                    className="w-24 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    data-testid="thumbnail-capture-timestamp-btn"
                    disabled={isLoading}
                    onClick={handleCaptureSubmit}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 whitespace-nowrap"
                  >
                    {isLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Clock className="h-3 w-3" />
                    )}
                    <span>Capture Frame</span>
                  </button>
                </div>
              ) : null}

              {onUploadThumbnail ? (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                    data-testid="thumbnail-upload-input"
                  />
                  <button
                    type="button"
                    data-testid="thumbnail-upload-btn"
                    disabled={isLoading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Upload className="h-3 w-3" />
                    <span>Upload Image</span>
                  </button>
                </>
              ) : null}

              {onResetToStart ? (
                <button
                  type="button"
                  data-testid="thumbnail-reset-start-btn"
                  disabled={
                    isLoading ||
                    (thumbnailSource === 'start' &&
                      defaultStartTimestamp != null &&
                      currentTimestamp === defaultStartTimestamp)
                  }
                  onClick={() => {
                    setInputError(null);
                    void onResetToStart(aspect);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>
                    Reset to Start
                    {defaultStartTimestamp != null
                      ? ` (${formatSecondsToTimecode(defaultStartTimestamp)})`
                      : ''}
                  </span>
                </button>
              ) : null}

              {thumbnailSource ? (
                <span className="ml-auto font-mono text-[10px] text-zinc-500">
                  Source:{' '}
                  {thumbnailSource === 'upload'
                    ? 'Custom upload'
                    : thumbnailSource === 'custom-timestamp'
                      ? 'Custom frame'
                      : 'Clip start'}
                </span>
              ) : null}
            </div>
            {displayedError ? (
              <p className="text-[11px] text-red-400">{displayedError}</p>
            ) : null}
          </div>
        ) : null}

        {/* Canvas */}
        <div className="flex justify-center bg-zinc-950 p-5">
          <div
            data-testid="thumbnail-modal-frame"
            data-aspect={aspect}
            className={`relative overflow-hidden rounded-lg border border-zinc-800 bg-black shadow-xl ${
              isVertical ? 'aspect-[9/16] w-full max-w-[300px]' : 'aspect-video w-full'
            }`}
          >
            <MediaFallbackImage
              src={imageUrl}
              alt={`${title} still thumbnail`}
              fallbackLabel="No still thumbnail available"
              isLoading={isLoading}
              loadingLabel={loadingLabel}
              className="h-full w-full object-cover"
            />

            {/* Subtle top/bottom contrast scrim when overlays are active */}
            {showShortsOverlay ? (
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/80" />
            ) : null}

            {/* Optional Hook Caption positioned in Top or Bottom BG band (never over center content) */}
            {hookText ? (() => {
              const zone = hookStyle
                ? getVerticalZoneFromAss(hookStyle.alignment) === 'bottom'
                  ? 'bottom'
                  : 'top'
                : hookPosition;
              const align = hookStyle ? getHorizontalAlignFromAss(hookStyle.alignment) : 'center';
              const justifyClass =
                align === 'left'
                  ? 'justify-start'
                  : align === 'right'
                    ? 'justify-end'
                    : 'justify-center';
              const renderedText = hookStyle
                ? applyTextCase(hookText, hookStyle.textCase)
                : hookText;
              const verticalOffsetClass = isVertical
                ? zone === 'bottom'
                  ? 'bottom-24'
                  : 'top-11'
                : zone === 'bottom'
                  ? 'bottom-16'
                  : 'top-4';
              const fontSizePx = hookStyle
                ? Math.max(
                    isVertical ? 14 : 16,
                    Math.round(hookStyle.fontSize * (isVertical ? 300 / 1080 : 420 / 1080))
                  )
                : isVertical
                  ? 14
                  : 18;
              return (
                <div
                  data-testid="thumbnail-modal-hook"
                  className={`pointer-events-none absolute inset-x-4 flex ${justifyClass} ${verticalOffsetClass}`}
                >
                  <div
                    className="max-w-full rounded px-3 py-1.5 break-words shadow-lg"
                    style={
                      hookStyle
                        ? {
                            fontFamily: hookStyle.cssFontFamily,
                            fontSize: `${fontSizePx}px`,
                            fontWeight:
                              hookStyle.fontWeight === 'black'
                                ? 900
                                : hookStyle.fontWeight === 'bold'
                                  ? 700
                                  : 500,
                            fontStyle: hookStyle.fontItalic ? 'italic' : 'normal',
                            color: hookStyle.textColor,
                            letterSpacing: `${(hookStyle.letterSpacing * (300 / 1080)).toFixed(2)}px`,
                            textAlign: align,
                            backgroundColor:
                              hookStyle.bgStyle === 'box'
                                ? hexWithAlphaRgba(hookStyle.bgColor, hookStyle.bgOpacity)
                                : 'transparent',
                            textShadow:
                              hookStyle.bgStyle === 'shadow'
                                ? `0 2px 6px rgba(0,0,0,0.92), 0 0 ${Math.max(1, Math.round(hookStyle.outlineWidth * 0.6))}px ${hookStyle.outlineColor}`
                                : 'none',
                          }
                        : {
                            backgroundColor: 'rgba(0,0,0,0.72)',
                            color: '#FFFFFF',
                            textAlign: align,
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            fontSize: `${fontSizePx}px`,
                          }
                    }
                  >
                    {renderedText}
                  </div>
                </div>
              );
            })() : null}

            {/* Duration stamp */}
            {durationLabel ? (
              <span
                className={`pointer-events-none absolute right-2.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-100 tabular-nums ${
                  isVertical && showShortsOverlay ? 'top-2.5' : 'bottom-2.5'
                }`}
              >
                {durationLabel}
              </span>
            ) : null}

            {/* Vertical Shorts UI safe-zone mockup */}
            {showShortsOverlay && isVertical ? (
              <>
                <div className="pointer-events-none absolute right-2.5 bottom-14 flex flex-col items-center gap-3 text-white/85">
                  <Heart className="h-4 w-4 drop-shadow" />
                  <MessageCircle className="h-4 w-4 drop-shadow" />
                  <Share2 className="h-4 w-4 drop-shadow" />
                  <Bookmark className="h-4 w-4 drop-shadow" />
                </div>
                <div className="pointer-events-none absolute inset-x-3 bottom-3 pr-10">
                  <div className="flex items-center gap-2">
                    {channelLogoUrl ? (
                      <img
                        src={channelLogoUrl}
                        alt={channelName}
                        referrerPolicy="no-referrer"
                        className="h-5 w-5 rounded-full object-cover border border-white/25"
                      />
                    ) : (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-800 text-[9px] font-bold text-zinc-200 border border-white/20">
                        {channelName.replace('@', '').slice(0, 1).toUpperCase() || 'C'}
                      </span>
                    )}
                    <span className="text-[11px] font-semibold text-white drop-shadow truncate">
                      {channelName}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-white/95 line-clamp-2 drop-shadow">
                    {title}
                  </p>
                  {tagline ? (
                    <p
                      data-testid="thumbnail-modal-tagline"
                      className="mt-0.5 text-[11px] leading-snug text-amber-200/95 line-clamp-2 drop-shadow"
                    >
                      {tagline}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}

            {/* 16:9 Source feed overlay */}
            {showShortsOverlay && !isVertical ? (
              <div className="pointer-events-none absolute inset-x-4 bottom-3 pr-16">
                <p className="text-sm font-semibold text-white drop-shadow truncate">
                  {title}
                </p>
                {tagline ? (
                  <p
                    data-testid="thumbnail-modal-tagline"
                    className="mt-0.5 text-xs text-amber-200/95 drop-shadow line-clamp-2"
                  >
                    {tagline}
                  </p>
                ) : null}
                {metadata.length > 0 ? (
                  <p className="mt-0.5 text-[11px] text-zinc-200/90 font-mono tabular-nums truncate">
                    {metadata.join(' · ')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer Metadata & Actions */}
        <div className="flex flex-col gap-3 border-t border-zinc-800 bg-zinc-900/30 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            {metadata.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 tabular-nums">
                {metadata.map((item, idx) => (
                  <span key={`${item}-${idx}`} className="inline-flex items-center gap-2">
                    {idx > 0 ? (
                      <span className="text-zinc-600" aria-hidden="true">
                        ·
                      </span>
                    ) : null}
                    <span className="font-mono">{item}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {pathLabel ? (
              <p className="font-mono text-[11px] text-zinc-500 truncate">{pathLabel}</p>
            ) : null}
          </div>

          {actions ? (
            <div className="flex items-center gap-2 shrink-0">{actions}</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
