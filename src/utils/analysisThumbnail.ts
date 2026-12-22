import type { ThumbnailDimensions } from '../types/studio';
import { parseTimecodeToSeconds } from './timecode';

export type ThumbnailAspect = '16:9' | '9:16';

export const THUMBNAIL_DIMENSIONS: Record<ThumbnailAspect, ThumbnailDimensions> = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 1080, height: 1920 },
};

const TIME_PATTERN = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d+)?$|^\d+(\.\d+)?$/;

/**
 * Default thumbnail timestamp for a clip: exact start timestamp of the clip range.
 * No automatic forward skip is applied unless the user specifies a custom timestamp.
 */
export function getClipThumbnailTimestampSeconds(range: string): number {
  const parts = range.split('-').map((p) => p.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return 0;
  }
  if (!TIME_PATTERN.test(parts[0]) || !TIME_PATTERN.test(parts[1])) {
    return 0;
  }

  const start = parseTimecodeToSeconds(parts[0]);
  if (!Number.isFinite(start) || start < 0) {
    return 0;
  }
  return Math.round(start * 100) / 100;
}

/**
 * Parse a user-entered timestamp ("MM:SS", "HH:MM:SS", or seconds like "18.5").
 * Returns null if the input is blank or invalid.
 */
export function parseThumbnailTimestampInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !TIME_PATTERN.test(trimmed)) {
    return null;
  }
  const parsed = parseTimecodeToSeconds(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

/**
 * Resolve relative Local Runner `/files/...` URLs against the configured runner origin.
 * Leaves `http(s)://`, `data:`, and `blob:` URLs unchanged.
 */
export function resolveRunnerMediaUrl(
  url: string | undefined | null,
  localApiUrl: string | undefined | null
): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/files/')) {
    const base = (localApiUrl || '').trim().replace(/\/+$/, '');
    return base ? `${base}${trimmed}` : trimmed;
  }
  return trimmed;
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Compute a centered cover-crop source rectangle matching targetW / targetH aspect ratio.
 */
export function computeCoverCropRect(
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): CropRect {
  if (srcW <= 0 || srcH <= 0 || targetW <= 0 || targetH <= 0) {
    return { sx: 0, sy: 0, sw: Math.max(0, srcW), sh: Math.max(0, srcH) };
  }
  const srcRatio = srcW / srcH;
  const targetRatio = targetW / targetH;
  if (Math.abs(srcRatio - targetRatio) < 0.0001) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }
  if (srcRatio > targetRatio) {
    const sw = srcH * targetRatio;
    const sx = (srcW - sw) / 2;
    return { sx, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / targetRatio;
  const sy = (srcH - sh) / 2;
  return { sx: 0, sy, sw: srcW, sh };
}

function drawCoverToJpegDataUrl(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  aspect: ThumbnailAspect,
  quality: number = 0.9
): { dataUrl: string; dimensions: ThumbnailDimensions } {
  const dimensions = THUMBNAIL_DIMENSIONS[aspect];
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context is unavailable.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, dimensions.width, dimensions.height);
  const { sx, sy, sw, sh } = computeCoverCropRect(
    srcW,
    srcH,
    dimensions.width,
    dimensions.height
  );
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dimensions.width, dimensions.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, dimensions };
}

/**
 * Extract a real cover-cropped JPEG frame from a browser-attached local video File.
 * Uses exact target dimensions: 1280x720 (16:9) or 1080x1920 (9:16).
 */
export function extractBrowserVideoFrame(
  file: File,
  targetSeconds: number,
  aspect: ThumbnailAspect = '16:9'
): Promise<{ dataUrl: string; dimensions: ThumbnailDimensions; timestampSeconds: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    let effectiveTimestamp = Math.max(0, targetSeconds);

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const timeoutId = window.setTimeout(() => {
      fail(`Timed out extracting frame from "${file.name}".`);
    }, 15_000);

    const captureFrame = () => {
      if (settled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) {
        fail(`No video frame available in "${file.name}".`);
        return;
      }

      try {
        const result = drawCoverToJpegDataUrl(video, vw, vh, aspect, 0.9);
        settled = true;
        cleanup();
        resolve({
          ...result,
          timestampSeconds: Math.round(effectiveTimestamp * 100) / 100,
        });
      } catch {
        fail('Could not encode video frame as JPEG.');
      }
    };

    video.onerror = () => {
      fail(`Could not decode video "${file.name}" in browser.`);
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const safeMax = duration > 0.2 ? duration - 0.1 : 0;
      const clamped = Math.max(0, safeMax > 0 ? Math.min(targetSeconds, safeMax) : 0);
      effectiveTimestamp = clamped;
      if (Math.abs(video.currentTime - clamped) < 0.05) {
        if (video.readyState >= 2) {
          captureFrame();
        } else {
          video.onloadeddata = captureFrame;
        }
      } else {
        video.onseeked = captureFrame;
        video.currentTime = clamped;
      }
    };

    video.src = objectUrl;
  });
}

/**
 * Normalize any user-uploaded image (PNG/JPEG/WebP) into a cover-cropped JPEG
 * with exact dimensions: 1280x720 (16:9) or 1080x1920 (9:16).
 */
export function normalizeUploadedThumbnail(
  file: File,
  aspect: ThumbnailAspect = '16:9'
): Promise<{ dataUrl: string; dimensions: ThumbnailDimensions }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    img.onerror = () => {
      cleanup();
      reject(new Error(`Could not read image "${file.name}". Please choose a JPEG, PNG, or WebP file.`));
    };

    img.onload = () => {
      try {
        const result = drawCoverToJpegDataUrl(img, img.naturalWidth, img.naturalHeight, aspect, 0.9);
        cleanup();
        resolve(result);
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Could not convert uploaded image to JPEG.'));
      }
    };

    img.src = objectUrl;
  });
}

/**
 * Convert an existing image URL (e.g. project/source thumbnail) to a properly dimensioned JPEG data URL
 * when no local video file is attached. Falls back to returning the original URL if cross-origin prevents canvas export.
 */
export function normalizeImageUrlToJpeg(
  imageUrl: string,
  aspect: ThumbnailAspect = '16:9'
): Promise<{ dataUrl: string; dimensions: ThumbnailDimensions }> {
  const dimensions = THUMBNAIL_DIMENSIONS[aspect];
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    img.onerror = () => {
      resolve({ dataUrl: imageUrl, dimensions });
    };

    img.onload = () => {
      try {
        const result = drawCoverToJpegDataUrl(img, img.naturalWidth, img.naturalHeight, aspect, 0.9);
        resolve(result);
      } catch {
        // Tainted cross-origin canvas; keep the original URL with target dimensions metadata
        resolve({ dataUrl: imageUrl, dimensions });
      }
    };

    if (!imageUrl) {
      reject(new Error('No thumbnail image URL provided.'));
      return;
    }
    img.src = imageUrl;
  });
}
