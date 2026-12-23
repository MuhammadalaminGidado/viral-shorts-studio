import type { RenderConfig, SrtCue, VideoQuality } from '../types/studio';

export const INTRO_STILL_DURATION_SECONDS = 3.0;

export function inferQualityFromDimensions(width: number, height: number): VideoQuality {
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);
  if (maxDim >= 3840 || minDim >= 2160) return '4k';
  if (maxDim >= 2560 || minDim >= 1440) return '2k';
  if (maxDim >= 1920 || minDim >= 1080) return '1080p';
  return '720p';
}

export function sanitizeVideoFilename(input: string): string {
  const trimmed = input.trim();
  const safe = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+/, '');
  if (!safe) return 'local_source.mp4';
  if (/\.(mp4|mov|mkv|webm|m4v|avi|mp3|wav|m4a|aac|ogg|flac)$/i.test(safe)) {
    return safe;
  }
  return `${safe}.mp4`;
}

export function slugifyProjectName(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'untitled-project';
}

export function buildRenderBaseFilename(
  config: Pick<RenderConfig, 'youtubeTitle' | 'quality' | 'sourcePath'>,
  fallbackStem = 'short'
): string {
  const sourceStem = config.sourcePath
    ? config.sourcePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, '') || ''
    : '';
  const baseSlug = slugifyProjectName(config.youtubeTitle || sourceStem || fallbackStem);
  return `${baseSlug}_${config.quality}.mp4`;
}

export function nextVersionedFilename(
  desiredFilename: string,
  existingFilenames: Iterable<string>
): string {
  const dotIdx = desiredFilename.lastIndexOf('.');
  const rawStem = dotIdx > 0 ? desiredFilename.slice(0, dotIdx) : desiredFilename;
  const ext = dotIdx > 0 ? desiredFilename.slice(dotIdx) : '.mp4';
  const baseStem = rawStem.replace(/ \(\d+\)$/, '');

  const escapedBase = baseStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const versionPattern = new RegExp(`^${escapedBase} \\((\\d+)\\)${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

  let maxVersion = 0;
  for (const name of existingFilenames) {
    const match = name.match(versionPattern);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxVersion) {
        maxVersion = n;
      }
    }
  }

  return `${baseStem} (${maxVersion + 1})${ext}`;
}

export function parseTimecodeToSeconds(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number.parseFloat(trimmed);
  }

  const parts = trimmed.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) {
    return 0;
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

export function formatSecondsToTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function parseRangeToDuration(range: string): number {
  const parts = range.split('-').map((p) => p.trim());
  if (parts.length !== 2) return 0;
  const start = parseTimecodeToSeconds(parts[0]);
  const end = parseTimecodeToSeconds(parts[1]);
  return Math.max(0, Math.round((end - start) * 10) / 10);
}

export function isValidTimeRange(range: string): boolean {
  const parts = range.split('-').map((p) => p.trim());
  if (parts.length !== 2) return false;
  const pattern = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d+)?$/;
  if (!pattern.test(parts[0]) || !pattern.test(parts[1])) return false;
  return parseTimecodeToSeconds(parts[1]) > parseTimecodeToSeconds(parts[0]);
}

export function srtTimestampToSeconds(ts: string): number {
  const match = ts.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return 0;
  const hours = Number.parseInt(match[1], 10);
  const mins = Number.parseInt(match[2], 10);
  const secs = Number.parseInt(match[3], 10);
  const ms = Number.parseInt(match[4], 10);
  return hours * 3600 + mins * 60 + secs + ms / 1000;
}

export function secondsToSrtTimestamp(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const totalMs = Math.round(clamped * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const remAfterHours = totalMs % 3_600_000;
  const mins = Math.floor(remAfterHours / 60_000);
  const remAfterMins = remAfterHours % 60_000;
  const secs = Math.floor(remAfterMins / 1000);
  const ms = remAfterMins % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function parseSrt(rawSrt: string): SrtCue[] {
  const normalized = rawSrt.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n\s*\n/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    let index = cues.length + 1;

    if (/^\d+$/.test(lines[0].trim())) {
      index = Number.parseInt(lines[0].trim(), 10);
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx] ?? '';
    const timeMatch = timeLine.match(
      /(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/
    );
    if (!timeMatch) continue;

    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    cues.push({
      index,
      startTime: timeMatch[1].replace('.', ','),
      endTime: timeMatch[2].replace('.', ','),
      text,
    });
  }

  return cues;
}

export function formatSrt(cues: SrtCue[]): string {
  return cues
    .map((cue, idx) => `${idx + 1}\n${cue.startTime} --> ${cue.endTime}\n${cue.text.trim()}`)
    .join('\n\n');
}

export function shiftSrtCues(cues: SrtCue[], offsetSeconds: number): SrtCue[] {
  return cues.map((cue, idx) => {
    const start = srtTimestampToSeconds(cue.startTime) + offsetSeconds;
    const end = srtTimestampToSeconds(cue.endTime) + offsetSeconds;
    return {
      index: idx + 1,
      startTime: secondsToSrtTimestamp(start),
      endTime: secondsToSrtTimestamp(Math.max(start + 0.1, end)),
      text: cue.text,
    };
  });
}

export function getActiveCueAtRenderTime(
  cues: SrtCue[],
  renderTimeSeconds: number,
  introDurationSeconds: number = INTRO_STILL_DURATION_SECONDS,
  subtitleOffsetSeconds: number = 0
): SrtCue | null {
  if (renderTimeSeconds < introDurationSeconds) {
    return null;
  }
  const dialogueTime = renderTimeSeconds - introDurationSeconds - subtitleOffsetSeconds;
  for (const cue of cues) {
    const start = srtTimestampToSeconds(cue.startTime);
    const end = srtTimestampToSeconds(cue.endTime);
    if (dialogueTime >= start && dialogueTime <= end) {
      return cue;
    }
  }
  return null;
}

export function resolveBackgroundTuning(config: RenderConfig): {
  bgBlurStrength: number;
  bgBrightness: number;
  bgSaturation: number;
} {
  const defaultBrightness = config.bgMode === 'image' ? -12 : -18;
  const defaultSaturation = config.bgMode === 'image' ? 100 : 115;
  return {
    bgBlurStrength: Math.min(60, Math.max(0, config.bgBlurStrength ?? 24)),
    bgBrightness: Math.min(30, Math.max(-50, config.bgBrightness ?? defaultBrightness)),
    bgSaturation: Math.min(200, Math.max(0, config.bgSaturation ?? defaultSaturation)),
  };
}

export function resolveCaptionAndIntroFlags(config: RenderConfig): {
  introDelayEnabled: boolean;
  introDurationSeconds: number;
  showCaptionOnIntro: boolean;
  showCaptionOnClip: boolean;
  hasAnyCaption: boolean;
  captionStartSeconds: number;
  captionEndSeconds: number | null;
  hasCustomCaptionTiming: boolean;
  introSoundEnabled: boolean;
  introRiserVolume: number;
  introHitVolume: number;
  subtitleOffsetSeconds: number;
} {
  const rawIntroDuration =
    config.introDelaySeconds !== undefined
      ? Math.min(10, Math.max(0, Number(config.introDelaySeconds) || 0))
      : config.introDelayEnabled === false
        ? 0
        : INTRO_STILL_DURATION_SECONDS;
  const introDurationSeconds = Math.round(rawIntroDuration * 10) / 10;
  const introDelayEnabled = introDurationSeconds > 0;

  const legacyShow = config.showHookCaption !== false;
  const showCaptionOnIntro =
    config.showCaptionOnIntro !== undefined ? config.showCaptionOnIntro : legacyShow;
  const showCaptionOnClip =
    config.showCaptionOnClip !== undefined
      ? config.showCaptionOnClip
      : Boolean(legacyShow && config.permanentHookCaption);

  const hasCustomCaptionTiming =
    config.captionStartSeconds !== undefined || config.captionEndSeconds !== undefined;
  const presetHasAny = (introDelayEnabled && showCaptionOnIntro) || showCaptionOnClip;

  const captionStartSeconds =
    config.captionStartSeconds !== undefined
      ? Math.max(0, Math.round(config.captionStartSeconds * 10) / 10)
      : introDelayEnabled && showCaptionOnIntro
        ? 0
        : introDurationSeconds;
  const captionEndSeconds =
    config.captionEndSeconds !== undefined
      ? config.captionEndSeconds === null
        ? null
        : Math.max(captionStartSeconds + 0.1, Math.round(config.captionEndSeconds * 10) / 10)
      : showCaptionOnClip
        ? null
        : introDurationSeconds;

  const hasAnyCaption = hasCustomCaptionTiming
    ? config.showHookCaption !== false &&
      (captionEndSeconds === null || captionEndSeconds > captionStartSeconds)
    : presetHasAny;

  return {
    introDelayEnabled,
    introDurationSeconds,
    showCaptionOnIntro,
    showCaptionOnClip,
    hasAnyCaption,
    captionStartSeconds,
    captionEndSeconds,
    hasCustomCaptionTiming,
    introSoundEnabled: introDelayEnabled && config.introSoundEnabled !== false,
    introRiserVolume: Math.min(200, Math.max(0, config.introRiserVolume ?? 100)),
    introHitVolume: Math.min(200, Math.max(0, config.introHitVolume ?? 100)),
    subtitleOffsetSeconds: Math.min(
      10,
      Math.max(-10, Math.round((config.subtitleOffsetSeconds ?? 0) * 10) / 10)
    ),
  };
}

export function isCaptionVisibleAtTime(
  config: RenderConfig,
  renderTimeSeconds: number
): boolean {
  const flags = resolveCaptionAndIntroFlags(config);
  if (!flags.hasAnyCaption || !config.hookText?.trim()) return false;
  if (flags.hasCustomCaptionTiming) {
    return (
      renderTimeSeconds >= flags.captionStartSeconds &&
      (flags.captionEndSeconds === null || renderTimeSeconds <= flags.captionEndSeconds)
    );
  }
  if (flags.introDelayEnabled && renderTimeSeconds < flags.introDurationSeconds) {
    return flags.showCaptionOnIntro;
  }
  return flags.showCaptionOnClip;
}

export function validateBuildShortPayload(config: RenderConfig): string[] {
  const errors: string[] = [];

  if (!config.sourcePath.trim()) {
    errors.push('Select a source video from this project.');
  }
  if (!isValidTimeRange(config.range)) {
    errors.push('Clip range must follow MM:SS-MM:SS with end time after start time.');
  }
  const duration = parseRangeToDuration(config.range);
  if (duration > 0 && (duration < 5 || duration > 180)) {
    errors.push('Short clip duration must be between 5 and 180 seconds.');
  }
  const captionFlags = resolveCaptionAndIntroFlags(config);
  if (captionFlags.hasAnyCaption && !config.hookText.trim()) {
    errors.push('Caption text is required when Caption is enabled for the intro or clip.');
  }
  if (
    captionFlags.hasCustomCaptionTiming &&
    captionFlags.captionEndSeconds !== null &&
    captionFlags.captionEndSeconds <= captionFlags.captionStartSeconds
  ) {
    errors.push('Caption end time must be greater than start time.');
  }
  if (captionFlags.introDelayEnabled && config.introMode === 'image' && !config.hookImagePath) {
    errors.push('Select a custom hook image or switch to timestamp frame capture.');
  }
  if (config.bgMode === 'image' && !config.bgImagePath) {
    errors.push('Select a background image from the Asset Library.');
  }
  if (config.videoScale !== undefined && (config.videoScale < 50 || config.videoScale > 200)) {
    errors.push('Video scale must be between 50% and 200%.');
  }
  if (config.videoOffsetX !== undefined && (config.videoOffsetX < -35 || config.videoOffsetX > 35)) {
    errors.push('Video horizontal offset must be between -35% and +35%.');
  }
  if (config.videoOffsetY !== undefined && (config.videoOffsetY < -35 || config.videoOffsetY > 35)) {
    errors.push('Video vertical offset must be between -35% and +35%.');
  }
  if (config.introDelaySeconds !== undefined && (config.introDelaySeconds < 0 || config.introDelaySeconds > 10)) {
    errors.push('Intro delay duration must be between 0 and 10 seconds.');
  }
  if (config.bgMode === 'solid' && !/^#[0-9A-Fa-f]{6}$/.test(config.bgColor)) {
    errors.push('Solid background color must be a valid 6-digit hex code.');
  }
  if (config.textColor && !/^#[0-9A-Fa-f]{6}$/.test(config.textColor)) {
    errors.push('Caption text color must be a valid 6-digit hex code.');
  }
  if (config.outlineColor && !/^#[0-9A-Fa-f]{6}$/.test(config.outlineColor)) {
    errors.push('Caption outline color must be a valid 6-digit hex code.');
  }
  if (
    config.captionBgStyle === 'box' &&
    config.captionBgColor &&
    !/^#[0-9A-Fa-f]{6}$/.test(config.captionBgColor)
  ) {
    errors.push('Caption backdrop color must be a valid 6-digit hex code.');
  }
  for (const overlay of config.overlays) {
    if (overlay.end <= overlay.start) {
      errors.push(`Timed overlay "${overlay.name}" end time must exceed start time.`);
    }
  }

  return errors;
}

export function buildCliPreviewCommand(projectSlug: string, config: RenderConfig): string {
  const captionFlags = resolveCaptionAndIntroFlags(config);
  const bgTuning = resolveBackgroundTuning(config);
  const args: string[] = [
    'python3 build_short.py',
    `--project "${projectSlug}"`,
    `--source "${config.sourcePath || 'source/video.mp4'}"`,
    `--range "${config.range}"`,
    `--quality ${config.quality}`,
    ...(!captionFlags.introDelayEnabled
      ? ['--no-intro-delay']
      : captionFlags.introDurationSeconds !== INTRO_STILL_DURATION_SECONDS
        ? [`--intro-duration ${captionFlags.introDurationSeconds}`]
        : []),
    ...(captionFlags.introDelayEnabled && !captionFlags.introSoundEnabled
      ? ['--no-intro-sound']
      : captionFlags.introDelayEnabled
        ? [
            ...(captionFlags.introRiserVolume !== 100
              ? [`--intro-riser-vol ${captionFlags.introRiserVolume}`]
              : []),
            ...(captionFlags.introHitVolume !== 100
              ? [`--intro-hit-vol ${captionFlags.introHitVolume}`]
              : []),
          ]
        : []),
    ...(!captionFlags.hasAnyCaption
      ? ['--no-hook-caption']
      : [
          `--hook-text "${config.hookText.replace(/"/g, '\\"')}"`,
          `--hook-pos ${config.hookPosition ?? 'center'}`,
          ...(captionFlags.hasCustomCaptionTiming
            ? [
                `--caption-start ${captionFlags.captionStartSeconds}`,
                ...(captionFlags.captionEndSeconds !== null
                  ? [`--caption-end ${captionFlags.captionEndSeconds}`]
                  : ['--caption-on-clip']),
              ]
            : [
                ...(captionFlags.introDelayEnabled && !captionFlags.showCaptionOnIntro
                  ? ['--no-caption-on-intro']
                  : []),
                ...(captionFlags.showCaptionOnClip ? ['--caption-on-clip'] : []),
                ...(captionFlags.introDelayEnabled &&
                captionFlags.showCaptionOnIntro &&
                captionFlags.showCaptionOnClip
                  ? ['--permanent-hook-caption']
                  : []),
              ]),
        ]),
    ...(config.showSubtitles === false ? ['--no-subtitles'] : []),
    ...(config.showSubtitles !== false && captionFlags.subtitleOffsetSeconds !== 0
      ? [`--subtitle-offset ${captionFlags.subtitleOffsetSeconds}`]
      : []),
  ];

  if (captionFlags.introDelayEnabled) {
    if (config.introMode === 'image' && config.hookImagePath) {
      args.push(`--hook-image "${config.hookImagePath}"`);
    } else {
      args.push(`--hook-at "${config.hookAt || '00:05'}"`);
    }
  }

  args.push(`--bg-mode ${config.bgMode}`);
  if (config.bgMode === 'solid') {
    args.push(`--bg-color "${config.bgColor}"`);
  } else if (config.bgMode === 'image' && config.bgImagePath) {
    args.push(`--bg-image "${config.bgImagePath}"`);
  }
  if (config.bgMode === 'blur' && bgTuning.bgBlurStrength !== 24) {
    args.push(`--bg-blur ${bgTuning.bgBlurStrength}`);
  }
  if (config.bgMode === 'blur' || config.bgMode === 'image') {
    const defBr = config.bgMode === 'image' ? -12 : -18;
    const defSat = config.bgMode === 'image' ? 100 : 115;
    if (bgTuning.bgBrightness !== defBr) {
      args.push(`--bg-brightness ${bgTuning.bgBrightness}`);
    }
    if (bgTuning.bgSaturation !== defSat) {
      args.push(`--bg-saturation ${bgTuning.bgSaturation}`);
    }
  }
  const videoScale = config.videoScale ?? 100;
  const videoOffsetX = config.videoOffsetX ?? 0;
  const videoOffsetY = config.videoOffsetY ?? 0;
  if (videoScale !== 100) {
    args.push(`--video-scale ${videoScale}`);
  }
  if (videoOffsetX !== 0) {
    args.push(`--video-offset-x ${videoOffsetX}`);
  }
  if (videoOffsetY !== 0) {
    args.push(`--video-offset-y ${videoOffsetY}`);
  }

  args.push(`--font "${config.font}"`);
  args.push(`--font-size ${config.fontSize}`);
  args.push(`--font-weight ${config.fontWeight ?? 'bold'}`);
  if (config.fontItalic) {
    args.push('--italic');
  }
  if (config.textCase && config.textCase !== 'normal') {
    args.push(`--text-case ${config.textCase}`);
  }
  args.push(`--text-color "${config.textColor ?? '#FFFFFF'}"`);
  args.push(`--outline-color "${config.outlineColor ?? '#000000'}"`);
  args.push(`--outline-width ${config.outlineWidth ?? 3}`);
  args.push(`--caption-bg-style ${config.captionBgStyle ?? 'box'}`);
  if ((config.captionBgStyle ?? 'box') === 'box') {
    args.push(`--caption-bg-color "${config.captionBgColor ?? '#000000'}"`);
    args.push(`--caption-bg-opacity ${config.captionBgOpacity ?? 0.65}`);
  }
  if (config.letterSpacing) {
    args.push(`--letter-spacing ${config.letterSpacing}`);
  }
  args.push(`--caption-align ${config.captionAlignment ?? 8}`);
  args.push(`--caption-margin-top ${config.captionMarginTop}`);
  args.push(`--caption-margin-x ${config.captionMarginX ?? 48}`);
  if (config.hookStyle && Object.keys(config.hookStyle).length > 0) {
    args.push(`--hook-style-json '${JSON.stringify(config.hookStyle)}'`);
  }

  if (config.logoPath) {
    args.push(`--logo "${config.logoPath}"`);
    if (config.logoPositionMode === 'custom') {
      args.push(`--logo-x ${config.logoX ?? 50}`, `--logo-y ${config.logoY ?? 82}`);
    } else {
      args.push(`--logo-pos ${config.logoPos}`);
    }
    args.push(`--logo-width ${config.logoWidth}`, `--logo-opacity ${config.logoOpacity}`);
  }

  for (const ov of config.overlays) {
    args.push(`--overlay "${ov.path}@${ov.start}-${ov.end}"`);
  }

  if (config.bgmPath) {
    args.push(`--bgm "${config.bgmPath}"`, `--bgm-db ${config.bgmDb}`);
  }

  return args.join(' \\\n  ');
}
