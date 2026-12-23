import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Bookmark,
  Heart,
  Layers,
  MessageCircle,
  Share2,
} from 'lucide-react';
import type { AssetItem, LogoPosition, RenderConfig } from '../types/studio';
import {
  applyTextCase,
  getHorizontalAlignFromAss,
  getVerticalZoneFromAss,
  hexWithAlphaRgba,
  resolveHookStyle,
  resolveSubtitleStyle,
  type ResolvedTextStyle,
} from '../utils/captionStyle';
import {
  getActiveCueAtRenderTime,
  isCaptionVisibleAtTime,
  parseRangeToDuration,
  parseSrt,
  resolveBackgroundTuning,
  resolveCaptionAndIntroFlags,
} from '../utils/timecode';
import { MediaFallbackImage } from './MediaFallbackImage';

interface PhonePreviewProps {
  config: RenderConfig;
  sourceThumbnailUrl?: string;
  thumbnailOverrideUrl?: string;
  previewTitle?: string;
  channelName?: string;
  allAssets: AssetItem[];
  requestedPhase?: { phase: 'thumbnail' | 'intro' | 'clip'; nonce: number };
  isThumbnailLoading?: boolean;
  thumbnailLoadingLabel?: string;
}

function logoPositionClass(pos: LogoPosition): string {
  switch (pos) {
    case 'top-left':
      return 'top-3 left-3';
    case 'top-center':
      return 'top-3 left-1/2 -translate-x-1/2';
    case 'top-right':
      return 'top-3 right-3';
    case 'bottom-left':
      return 'bottom-4 left-3';
    case 'bottom-center':
    default:
      return 'bottom-4 left-1/2 -translate-x-1/2';
  }
}

function buildOutlineTextShadow(
  outlineColor: string,
  outlinePx: number,
  withDropShadow: boolean
): string {
  const shadows: string[] = [];
  if (outlinePx > 0) {
    const r = Math.max(1, Math.min(3, outlinePx));
    shadows.push(
      `${-r}px ${-r}px 0 ${outlineColor}`,
      `${r}px ${-r}px 0 ${outlineColor}`,
      `${-r}px ${r}px 0 ${outlineColor}`,
      `${r}px ${r}px 0 ${outlineColor}`,
      `0 ${-r}px 0 ${outlineColor}`,
      `0 ${r}px 0 ${outlineColor}`,
      `${-r}px 0 0 ${outlineColor}`,
      `${r}px 0 0 ${outlineColor}`
    );
  }
  if (withDropShadow) {
    shadows.push('0 2px 6px rgba(0,0,0,0.92)');
  }
  return shadows.length > 0 ? shadows.join(', ') : 'none';
}

export function PhonePreview({
  config,
  sourceThumbnailUrl,
  thumbnailOverrideUrl,
  previewTitle,
  channelName = '@channel',
  allAssets,
  requestedPhase,
  isThumbnailLoading = false,
  thumbnailLoadingLabel,
}: PhonePreviewProps) {
  const captionFlags = resolveCaptionAndIntroFlags(config);
  const bgTuning = resolveBackgroundTuning(config);
  const introDuration = captionFlags.introDurationSeconds;
  const introDelayEnabled = captionFlags.introDelayEnabled;
  const showCaptionOnIntro = captionFlags.showCaptionOnIntro;
  const showCaptionOnClip = captionFlags.showCaptionOnClip;
  const showHookCaption = captionFlags.hasAnyCaption;
  const showSubtitles = config.showSubtitles !== false;

  const clipDuration = Math.max(15, parseRangeToDuration(config.range));
  const totalDuration = introDuration + clipDuration;
  const [viewMode, setViewMode] = useState<'thumbnail' | 'timeline'>('thumbnail');
  const [showShortsOverlay, setShowShortsOverlay] = useState<boolean>(true);
  const [previewTime, setPreviewTime] = useState<number>(4.5);

  const lastHandledNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!requestedPhase || lastHandledNonceRef.current === requestedPhase.nonce) return;
    lastHandledNonceRef.current = requestedPhase.nonce;
    if (requestedPhase.phase === 'thumbnail') {
      setViewMode('thumbnail');
    } else if (requestedPhase.phase === 'intro' && introDelayEnabled) {
      setViewMode('timeline');
      setPreviewTime(Math.max(0.2, Math.round(introDuration * 0.4 * 10) / 10));
    } else {
      setViewMode('timeline');
      setPreviewTime((prev) =>
        introDelayEnabled
          ? prev < introDuration
            ? introDuration + 1.5
            : prev
          : Math.min(clipDuration, Math.max(0.5, prev))
      );
    }
  }, [requestedPhase, introDelayEnabled, introDuration, clipDuration]);

  const clampedTime = Math.min(totalDuration, Math.max(0, previewTime));
  const isIntroPhase = introDelayEnabled && clampedTime < introDuration;
  const activePhase =
    viewMode === 'thumbnail' ? 'thumbnail' : isIntroPhase ? 'intro' : 'clip';
  const isCaptionVisibleNow = isCaptionVisibleAtTime(config, clampedTime);

  const cues = useMemo(() => parseSrt(config.srtContent), [config.srtContent]);
  const activeCue = getActiveCueAtRenderTime(
    cues,
    clampedTime,
    introDuration,
    captionFlags.subtitleOffsetSeconds
  );
  const hookAsset = allAssets.find((a) => a.id === config.hookImageAssetId);
  const bgAsset = allAssets.find((a) => a.id === config.bgImageAssetId);
  const logoAsset = allAssets.find((a) => a.id === config.logoAssetId);

  const activeOverlays = config.overlays.filter(
    (ov) => clampedTime >= ov.start && clampedTime <= ov.end
  );

  const subtitleStyle = resolveSubtitleStyle(config);
  const hookStyle = resolveHookStyle(config);

  // Scale canvas dimensions proportionally (preview frame is 270px wide = 1/4 of 1080px)
  const previewScale = 270 / 1080;
  const maxBandMarginPx = 112; // Keeps text inside 164px (34.17%) BG band on 480px preview height
  const logoWidthPx = Math.max(24, Math.round(config.logoWidth * previewScale));

  const buildTextCss = (s: ResolvedTextStyle, minFontPx: number): CSSProperties => {
    const fontPx = Math.max(minFontPx, Math.round(s.fontSize * previewScale * 0.95));
    const outlinePx = Math.round(s.outlineWidth * previewScale * 1.4);
    const letterSpacingPx = Number((s.letterSpacing * previewScale).toFixed(2));
    return {
      fontFamily: s.cssFontFamily,
      fontSize: `${fontPx}px`,
      fontWeight: s.fontWeight === 'black' ? 900 : s.fontWeight === 'bold' ? 700 : 500,
      fontStyle: s.fontItalic ? 'italic' : 'normal',
      color: s.textColor,
      letterSpacing: `${letterSpacingPx}px`,
      lineHeight: 1.2,
      textShadow:
        s.bgStyle === 'box'
          ? 'none'
          : buildOutlineTextShadow(
              s.outlineColor,
              outlinePx,
              s.bgStyle === 'shadow'
            ),
      backgroundColor:
        s.bgStyle === 'box'
          ? hexWithAlphaRgba(s.bgColor, s.bgOpacity)
          : 'transparent',
    };
  };

  const buildContainerCss = (
    s: ResolvedTextStyle,
    options?: { minEdge?: number; maxEdge?: number }
  ): CSSProperties => {
    const horizAlign = getHorizontalAlignFromAss(s.alignment);
    const vertZone = getVerticalZoneFromAss(s.alignment) === 'bottom' ? 'bottom' : 'top';
    const horizMarginPx = Math.max(6, Math.round(s.marginX * previewScale));
    const rawEdgePx = Math.round(s.marginV * previewScale);
    const minEdge = options?.minEdge ?? 8;
    const maxEdge = options?.maxEdge ?? maxBandMarginPx;
    const safeEdgePx = Math.min(maxEdge, Math.max(minEdge, rawEdgePx));

    return {
      left: `${horizMarginPx}px`,
      right: `${horizMarginPx}px`,
      height: '34.17%',
      overflow: 'hidden',
      display: 'flex',
      justifyContent:
        horizAlign === 'left'
          ? 'flex-start'
          : horizAlign === 'right'
            ? 'flex-end'
            : 'center',
      textAlign: horizAlign,
      ...(vertZone === 'top'
        ? { top: 0, alignItems: 'flex-start', paddingTop: `${safeEdgePx}px` }
        : { bottom: 0, alignItems: 'flex-end', paddingBottom: `${safeEdgePx}px` }),
    };
  };

  const captionContainerStyle = buildContainerCss(subtitleStyle);
  const captionTextStyle = buildTextCss(subtitleStyle, 10);

  const hookVertZone =
    getVerticalZoneFromAss(hookStyle.alignment) === 'bottom' ? 'bottom' : 'top';
  const introContainerStyle = buildContainerCss(hookStyle, {
    minEdge: hookVertZone === 'bottom' && viewMode === 'thumbnail' && showShortsOverlay ? 84 : 16,
    maxEdge: hookVertZone === 'bottom' && viewMode === 'thumbnail' && showShortsOverlay ? 108 : 88,
  });
  const introTextStyle = buildTextCss(hookStyle, 13);

  const effectiveSourceThumb = thumbnailOverrideUrl || sourceThumbnailUrl;
  const introSrc =
    thumbnailOverrideUrl ||
    (config.introMode === 'image' && hookAsset?.previewUrl
      ? hookAsset.previewUrl
      : sourceThumbnailUrl);
  const thumbnailSrc = introSrc;

  const videoScale = Math.min(200, Math.max(50, config.videoScale ?? 100));
  const videoOffsetX = Math.min(35, Math.max(-35, config.videoOffsetX ?? 0));
  const videoOffsetY = Math.min(35, Math.max(-35, config.videoOffsetY ?? 0));
  const framedVideoStyle: CSSProperties = {
    left: `${50 + videoOffsetX}%`,
    top: `${50 + videoOffsetY}%`,
    width: `${videoScale}%`,
    transform: 'translate(-50%, -50%)',
  };
  const bgBrightnessCss = Math.max(0.2, 1 + bgTuning.bgBrightness / 100);
  const bgSaturationCss = Math.max(0, bgTuning.bgSaturation / 100);
  const bgBlurCssPx = Math.max(0, Math.round(bgTuning.bgBlurStrength * 0.75));

  const rawCaptionText =
    activeCue?.text || cues[0]?.text || 'Subtitle Position Preview';
  const renderedCaptionText = applyTextCase(rawCaptionText, subtitleStyle.textCase);
  const renderedHookText = applyTextCase(
    config.hookText || 'Opening Hook Caption',
    hookStyle.textCase
  );
  const displayTitle = (previewTitle || config.youtubeTitle || 'Untitled Short').trim();

  return (
    <div className="flex flex-col items-center">
      {/* Phase selector + time scrub / thumbnail controls */}
      <div className="w-full max-w-[300px] mb-3 space-y-2">
        <div className="grid grid-cols-3 gap-1 rounded-md bg-zinc-900 p-1 border border-zinc-800">
          <button
            type="button"
            onClick={() => setViewMode('thumbnail')}
            className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activePhase === 'thumbnail'
                ? 'bg-amber-500 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Thumbnail
          </button>
          <button
            type="button"
            disabled={!introDelayEnabled}
            onClick={() => {
              if (!introDelayEnabled) return;
              setViewMode('timeline');
              setPreviewTime(Math.max(0.2, Math.round(introDuration * 0.4 * 10) / 10));
            }}
            className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              activePhase === 'intro'
                ? 'bg-amber-500 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {introDelayEnabled ? `0–${introDuration}s Intro` : 'No Delay'}
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('timeline');
              setPreviewTime(introDelayEnabled ? introDuration + 1.5 : 1.5);
            }}
            className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activePhase === 'clip'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {introDelayEnabled ? `${introDuration}s+ Clip` : '0:00+ Clip'}
          </button>
        </div>

        {activePhase === 'thumbnail' ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowShortsOverlay((v) => !v)}
              aria-pressed={showShortsOverlay}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                showShortsOverlay
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Layers className="h-3 w-3" />
              <span>Shorts UI</span>
            </button>
            <span className="font-mono text-[10px] text-zinc-500 tabular-nums truncate">
              Still · {clipDuration}s clip
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <label htmlFor="preview-scrub-slider" className="sr-only">
              Preview timeline seconds
            </label>
            <input
              id="preview-scrub-slider"
              type="range"
              min={0}
              max={totalDuration}
              step={0.5}
              value={clampedTime}
              onChange={(e) => setPreviewTime(Number.parseFloat(e.target.value))}
              className="w-full accent-amber-500"
            />
            <span className="font-mono text-[11px] text-zinc-300 tabular-nums w-11 text-right shrink-0">
              {clampedTime.toFixed(1)}s
            </span>
          </div>
        )}
      </div>

      {/* 9:16 Vertical Phone Canvas */}
      <div
        data-testid="phone-preview-canvas"
        data-phase={activePhase}
        className="relative w-[270px] h-[480px] overflow-hidden rounded-[22px] border-2 border-zinc-700 bg-zinc-950 shadow-2xl select-none"
      >
        {/* Background Layer */}
        {config.bgMode === 'solid' ? (
          <div
            className="absolute inset-0"
            style={{ backgroundColor: config.bgColor || '#09090b' }}
          />
        ) : config.bgMode === 'image' && bgAsset?.previewUrl ? (
          <div
            className="absolute inset-0 overflow-hidden"
            style={{
              filter: `brightness(${bgBrightnessCss.toFixed(2)}) saturate(${bgSaturationCss.toFixed(2)})`,
            }}
          >
            <MediaFallbackImage
              src={bgAsset.previewUrl}
              alt="Custom 9:16 background"
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div
            className="absolute inset-0 overflow-hidden"
            style={{
              filter: `blur(${bgBlurCssPx}px) brightness(${bgBrightnessCss.toFixed(2)}) saturate(${bgSaturationCss.toFixed(2)})`,
            }}
          >
            <MediaFallbackImage
              src={effectiveSourceThumb}
              alt="Blurred video background"
              className="h-full w-full object-cover scale-110"
            />
          </div>
        )}

        {/* Phase 0: Still-Image Thumbnail Preview (Shorts Feed View) */}
        {activePhase === 'thumbnail' ? (
          <div className="absolute inset-0">
            <MediaFallbackImage
              src={thumbnailSrc}
              alt="Video still thumbnail preview"
              fallbackLabel="No still thumbnail selected"
              isLoading={isThumbnailLoading}
              loadingLabel={thumbnailLoadingLabel}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/10 to-black/80" />

            {/* Styled hook caption preview (independent hookStyle) */}
            {showHookCaption && config.hookText?.trim() ? (
              <div
                data-testid="preview-thumbnail-hook"
                data-alignment={hookStyle.alignment}
                className="absolute z-20 pointer-events-none"
                style={introContainerStyle}
              >
                <div
                  className="inline-block rounded px-2.5 py-1.5 max-w-full break-words"
                  style={introTextStyle}
                >
                  {renderedHookText}
                </div>
              </div>
            ) : null}

            {/* Optional YouTube Shorts shelf overlay & safe zones */}
            {showShortsOverlay ? (
              <>
                <div
                  data-testid="preview-shorts-overlay"
                  className="pointer-events-none absolute right-2.5 bottom-16 z-20 flex flex-col items-center gap-3 text-white/85"
                >
                  <Heart className="h-4 w-4 drop-shadow" />
                  <MessageCircle className="h-4 w-4 drop-shadow" />
                  <Share2 className="h-4 w-4 drop-shadow" />
                  <Bookmark className="h-4 w-4 drop-shadow" />
                </div>
                <div className="pointer-events-none absolute inset-x-3 bottom-5 z-20 pr-10">
                  <div className="flex items-center gap-1.5">
                    {logoAsset?.previewUrl ? (
                      <img
                        src={logoAsset.previewUrl}
                        alt={logoAsset.name}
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
                  <p className="mt-1 text-[11px] leading-snug font-medium text-white/95 line-clamp-2 drop-shadow">
                    {displayTitle}
                  </p>
                </div>
              </>
            ) : null}
          </div>
        ) : activePhase === 'intro' ? (
          /* Phase 1: 0.0s - 3.0s Still-Image Intro framed over the chosen 9:16 background */
          <>
            <div
              data-testid="preview-video-frame"
              data-scale={videoScale}
              data-offset-y={videoOffsetY}
              className="absolute z-10"
              style={framedVideoStyle}
            >
              <div className="relative aspect-video w-full overflow-hidden border border-white/15 bg-black shadow-lg">
                <MediaFallbackImage
                  src={introSrc}
                  alt="3.0s Still Intro Frame"
                  isLoading={isThumbnailLoading}
                  loadingLabel={thumbnailLoadingLabel}
                  className="h-full w-full object-cover brightness-90"
                />
                <span className="absolute bottom-1 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 tabular-nums">
                  Intro · {videoScale}%
                </span>
              </div>
            </div>
            {isCaptionVisibleNow ? (
              <div
                data-testid="preview-intro-hook"
                data-alignment={hookStyle.alignment}
                className="absolute z-20 pointer-events-none"
                style={introContainerStyle}
              >
                <div className="max-w-full">
                  <div
                    className="inline-block rounded px-2.5 py-1.5 max-w-full break-words"
                    style={introTextStyle}
                  >
                    {renderedHookText}
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-zinc-300 drop-shadow">
                    {captionFlags.hasCustomCaptionTiming
                      ? `Caption ${captionFlags.captionStartSeconds}s–${captionFlags.captionEndSeconds ?? 'End'}`
                      : showCaptionOnClip
                        ? 'Caption on Intro + Clip'
                        : captionFlags.introSoundEnabled
                          ? `Still Intro (${introDuration}s) · Riser + Hit`
                          : `Still Intro (${introDuration}s) · Muted`}
                  </p>
                </div>
              </div>
            ) : (
              <div className="absolute inset-x-0 bottom-4 z-20 flex justify-center pointer-events-none">
                <p className="rounded bg-black/55 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                  {showCaptionOnClip || captionFlags.hasCustomCaptionTiming
                    ? 'Still Intro · Caption Starts on Clip'
                    : 'Still Intro · Caption Off'}
                </p>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Clip Caption (shown when active at the current timeline second) */}
            {isCaptionVisibleNow ? (
              <div
                data-testid="preview-permanent-hook"
                data-alignment={hookStyle.alignment}
                className="absolute z-25 pointer-events-none"
                style={introContainerStyle}
              >
                <div
                  className="inline-block rounded px-2.5 py-1.5 max-w-full break-words"
                  style={introTextStyle}
                >
                  {renderedHookText}
                </div>
              </div>
            ) : null}

            {/* Positioned Subtitles (independent subtitleStyle in Top/Bottom BG bands) */}
            {showSubtitles ? (
              <div
                data-testid="preview-caption-layer"
                data-alignment={subtitleStyle.alignment}
                className="absolute z-20 flex pointer-events-none"
                style={captionContainerStyle}
              >
                <div className="px-2.5 py-1 rounded max-w-full break-words" style={captionTextStyle}>
                  {renderedCaptionText}
                </div>
              </div>
            ) : null}

            {/* Resizable 16:9 Video Frame over chosen 9:16 background */}
            <div
              data-testid="preview-video-frame"
              data-scale={videoScale}
              data-offset-y={videoOffsetY}
              className="absolute z-10"
              style={framedVideoStyle}
            >
              <div className="relative aspect-video w-full overflow-hidden border border-white/15 bg-black shadow-lg">
                <MediaFallbackImage
                  src={effectiveSourceThumb}
                  alt="Centered 16:9 source frame"
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-1 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 tabular-nums">
                  {videoScale}% · {config.range}
                </span>
              </div>
            </div>
          </>
        )}

        {/* Persistent Primary Brand Logo (hidden under Shorts UI overlay in Thumbnail mode) */}
        {logoAsset && !(activePhase === 'thumbnail' && showShortsOverlay) ? (
          <div
            data-testid="preview-logo-layer"
            className={`absolute z-30 pointer-events-none ${
              config.logoPositionMode === 'custom' ? '' : logoPositionClass(config.logoPos)
            }`}
            style={{
              width: `${logoWidthPx}px`,
              opacity: config.logoOpacity,
              ...(config.logoPositionMode === 'custom'
                ? {
                    left: `${Math.min(100, Math.max(0, config.logoX ?? 50))}%`,
                    top: `${Math.min(100, Math.max(0, config.logoY ?? 82))}%`,
                    transform: 'translate(-50%, -50%)',
                  }
                : {}),
            }}
          >
            <MediaFallbackImage
              src={logoAsset.previewUrl}
              alt={logoAsset.name}
              className="w-full h-auto rounded object-contain drop-shadow"
            />
          </div>
        ) : null}

        {/* Repeatable Timed Overlays (--overlay path@START-END) */}
        {activePhase !== 'thumbnail' && activeOverlays.length > 0 ? (
          <div className="absolute right-3 top-1/3 z-30 flex flex-col gap-1.5 pointer-events-none">
            {activeOverlays.map((ov) => (
              <div
                key={ov.id}
                className="flex items-center gap-1.5 rounded border border-amber-400/60 bg-zinc-950/90 px-2 py-1 shadow-lg"
              >
                {ov.previewUrl ? (
                  <img
                    src={ov.previewUrl}
                    alt={ov.name}
                    referrerPolicy="no-referrer"
                    className="h-6 w-6 rounded object-cover"
                  />
                ) : null}
                <div className="text-[10px] font-medium text-zinc-100 max-w-[90px] truncate">
                  {ov.name}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {/* Bottom Canvas Metadata Overlay */}
        {!(activePhase === 'thumbnail' && showShortsOverlay) ? (
          <div className="absolute bottom-1 inset-x-0 flex justify-center pointer-events-none z-20">
            <span className="font-mono text-[9px] text-zinc-400/80">
              {config.quality === '2k' ? '1440×2560' : '1080×1920'}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
