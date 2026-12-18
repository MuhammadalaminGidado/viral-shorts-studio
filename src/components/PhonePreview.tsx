import { useMemo, useState } from 'react';
import type { AssetItem, LogoPosition, RenderConfig } from '../types/studio';
import {
  INTRO_STILL_DURATION_SECONDS,
  getActiveCueAtRenderTime,
  parseRangeToDuration,
  parseSrt,
} from '../utils/timecode';
import { MediaFallbackImage } from './MediaFallbackImage';

interface PhonePreviewProps {
  config: RenderConfig;
  sourceThumbnailUrl?: string;
  allAssets: AssetItem[];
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

export function PhonePreview({
  config,
  sourceThumbnailUrl,
  allAssets,
}: PhonePreviewProps) {
  const clipDuration = Math.max(15, parseRangeToDuration(config.range));
  const totalDuration = INTRO_STILL_DURATION_SECONDS + clipDuration;
  const [previewTime, setPreviewTime] = useState<number>(4.5);

  const clampedTime = Math.min(totalDuration, Math.max(0, previewTime));
  const isIntroPhase = clampedTime < INTRO_STILL_DURATION_SECONDS;

  const cues = useMemo(() => parseSrt(config.srtContent), [config.srtContent]);
  const activeCue = getActiveCueAtRenderTime(
    cues,
    clampedTime,
    INTRO_STILL_DURATION_SECONDS
  );

  const hookAsset = allAssets.find((a) => a.id === config.hookImageAssetId);
  const bgAsset = allAssets.find((a) => a.id === config.bgImageAssetId);
  const logoAsset = allAssets.find((a) => a.id === config.logoAssetId);

  const activeOverlays = config.overlays.filter(
    (ov) => clampedTime >= ov.start && clampedTime <= ov.end
  );

  // Scale canvas dimensions proportionally (preview frame is ~270px wide = 1/4 of 1080px)
  const previewScale = 270 / 1080;
  const topCaptionOffsetPx = Math.round(config.captionMarginTop * previewScale);
  const captionFontPx = Math.max(11, Math.round(config.fontSize * previewScale * 0.95));
  const logoWidthPx = Math.max(24, Math.round(config.logoWidth * previewScale));

  const introSrc =
    config.introMode === 'image' && hookAsset?.previewUrl
      ? hookAsset.previewUrl
      : sourceThumbnailUrl;

  return (
    <div className="flex flex-col items-center">
      {/* Phase selector + time scrub */}
      <div className="w-full max-w-[300px] mb-3 space-y-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-md bg-zinc-900 p-1 border border-zinc-800">
          <button
            type="button"
            onClick={() => setPreviewTime(1.2)}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              isIntroPhase
                ? 'bg-amber-500 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            0–3s Still Intro
          </button>
          <button
            type="button"
            onClick={() => setPreviewTime(4.5)}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              !isIntroPhase
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            3s+ Active Clip
          </button>
        </div>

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
          <span className="font-mono text-[11px] text-zinc-300 tabular-nums w-11 text-right">
            {clampedTime.toFixed(1)}s
          </span>
        </div>
      </div>

      {/* 9:16 Vertical Phone Canvas */}
      <div
        data-testid="phone-preview-canvas"
        data-phase={isIntroPhase ? 'intro' : 'clip'}
        className="relative w-[270px] h-[480px] overflow-hidden rounded-[22px] border-2 border-zinc-700 bg-zinc-950 shadow-2xl select-none"
      >
        {/* Background Layer */}
        {config.bgMode === 'solid' ? (
          <div
            className="absolute inset-0"
            style={{ backgroundColor: config.bgColor || '#09090b' }}
          />
        ) : config.bgMode === 'image' && bgAsset?.previewUrl ? (
          <MediaFallbackImage
            src={bgAsset.previewUrl}
            alt="Custom 9:16 background"
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 overflow-hidden">
            <MediaFallbackImage
              src={sourceThumbnailUrl}
              alt="Blurred video background"
              className="h-full w-full object-cover scale-110 blur-xl brightness-[0.35]"
            />
          </div>
        )}

        {/* Phase 1: 0.0s - 3.0s Still-Image Intro */}
        {isIntroPhase ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <MediaFallbackImage
              src={introSrc}
              alt="3.0s Still Intro Frame"
              className="h-full w-full object-cover brightness-75"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/30 to-black/70" />
            <div
              className="relative z-10 px-5 text-center"
              style={{ fontFamily: config.font }}
            >
              <div
                className="inline-block rounded bg-amber-500/95 px-3 py-1.5 font-bold uppercase tracking-tight text-zinc-950 shadow-lg"
                style={{ fontSize: `${Math.max(13, captionFontPx)}px`, lineHeight: 1.2 }}
              >
                {config.hookText || 'Opening Hook Caption'}
              </div>
              <p className="mt-2 font-mono text-[10px] text-zinc-300">
                Still Intro · Tension Riser + Bass Hit
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Top Captions (Alignment=8) */}
            <div
              className="absolute inset-x-3 z-20 flex justify-center text-center pointer-events-none"
              style={{
                top: `${topCaptionOffsetPx}px`,
                fontFamily: config.font,
              }}
            >
              <div
                className="px-2.5 py-1 rounded bg-black/55 text-white font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] leading-tight"
                style={{ fontSize: `${captionFontPx}px` }}
              >
                {activeCue?.text ||
                  cues[0]?.text ||
                  'Top SRT Caption Preview'}
              </div>
            </div>

            {/* Centered 16:9 Widescreen Frame */}
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 z-10 px-0.5">
              <div className="relative aspect-video w-full overflow-hidden border-y border-white/15 bg-black">
                <MediaFallbackImage
                  src={sourceThumbnailUrl}
                  alt="Centered 16:9 source frame"
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-1 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300">
                  16:9 · {config.range}
                </span>
              </div>
            </div>
          </>
        )}

        {/* Persistent Primary Brand Logo */}
        {logoAsset ? (
          <div
            className={`absolute z-30 pointer-events-none ${logoPositionClass(config.logoPos)}`}
            style={{
              width: `${logoWidthPx}px`,
              opacity: config.logoOpacity,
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
        {activeOverlays.length > 0 ? (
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
        <div className="absolute bottom-1 inset-x-0 flex justify-center pointer-events-none z-20">
          <span className="font-mono text-[9px] text-zinc-400/80">
            {config.quality === '2k' ? '1440×2560' : '1080×1920'}
          </span>
        </div>
      </div>
    </div>
  );
}
