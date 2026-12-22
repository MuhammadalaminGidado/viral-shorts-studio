import { parseTimecodeToSeconds } from './timecode';

/**
 * Compute a representative frame timestamp inside a clip range.
 * Skips up to 2.0s (capped at 20% of clip duration) to avoid dark fade-ins or hard cuts.
 */
export function getClipThumbnailTimestampSeconds(range: string): number {
  const parts = range.split('-').map((p) => p.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return 0;
  }
  const timePattern = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d+)?$|^\d+(\.\d+)?$/;
  if (!timePattern.test(parts[0]) || !timePattern.test(parts[1])) {
    return 0;
  }

  const start = parseTimecodeToSeconds(parts[0]);
  const end = parseTimecodeToSeconds(parts[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return Math.max(0, Number.isFinite(start) ? start : 0);
  }

  const duration = end - start;
  const offset = Math.min(2.0, duration * 0.2);
  const target = Math.min(end - 0.1, start + offset);
  return Math.round(Math.max(start, target) * 100) / 100;
}

/**
 * Extract a real JPEG frame from a browser-attached local video File at targetSeconds.
 */
export function extractBrowserVideoFrame(
  file: File,
  targetSeconds: number,
  maxWidth: number = 960
): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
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

      const scale = vw > maxWidth ? maxWidth / vw : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        fail('Browser canvas context is unavailable.');
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        settled = true;
        cleanup();
        resolve(dataUrl);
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
