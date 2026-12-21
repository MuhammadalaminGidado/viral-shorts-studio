import type { BrowserCookieSource, SourceVideo } from '../types/studio';

export type SourceOrigin = NonNullable<SourceVideo['origin']>;
export type RemoteSourceOrigin = Exclude<SourceOrigin, 'local'>;

export interface BrowserCookieOption {
  value: BrowserCookieSource;
  label: string;
}

export const BROWSER_COOKIE_OPTIONS: BrowserCookieOption[] = [
  { value: '', label: 'None' },
  { value: 'chrome', label: 'Chrome' },
  { value: 'safari', label: 'Safari' },
  { value: 'firefox', label: 'Firefox' },
  { value: 'edge', label: 'Edge' },
  { value: 'brave', label: 'Brave' },
];

export const DIRECT_MEDIA_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.m4v',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
] as const;

export interface DetectedSourceInfo {
  valid: boolean;
  origin: RemoteSourceOrigin;
  platform: string;
  modeLabel: string;
  supportsQualitySelection: boolean;
  suggestCookies: boolean;
  hint?: string;
  error?: string;
  gdriveFileId?: string;
  isGdriveFolder?: boolean;
  directFilename?: string;
  directExtension?: string;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
}

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = normalizeHostname(parsed.hostname);
    return (
      matchesDomain(host, 'youtube.com') ||
      matchesDomain(host, 'youtube-nocookie.com') ||
      matchesDomain(host, 'youtu.be')
    );
  } catch {
    return false;
  }
}

export function isGoogleDriveFolderUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = normalizeHostname(parsed.hostname);
    if (!matchesDomain(host, 'drive.google.com')) return false;
    return /\/drive\/(?:u\/\d+\/)?folders\/[a-zA-Z0-9_-]+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = normalizeHostname(parsed.hostname);
    if (
      !matchesDomain(host, 'drive.google.com') &&
      !matchesDomain(host, 'drive.usercontent.google.com') &&
      !matchesDomain(host, 'docs.google.com')
    ) {
      return null;
    }

    if (/\/drive\/(?:u\/\d+\/)?folders\//.test(parsed.pathname)) {
      return null;
    }

    const filePathMatch = parsed.pathname.match(/\/(?:file\/d|d)\/([a-zA-Z0-9_-]{10,})/);
    if (filePathMatch?.[1]) {
      return filePathMatch[1];
    }

    const queryId = parsed.searchParams.get('id')?.trim();
    if (queryId && /^[a-zA-Z0-9_-]{10,}$/.test(queryId)) {
      return queryId;
    }

    return null;
  } catch {
    return null;
  }
}

export function getDirectMediaInfo(
  rawUrl: string
): { filename: string; extension: string } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const decodedPath = decodeURIComponent(parsed.pathname);
    const segments = decodedPath.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1] ?? '';
    const dotIndex = lastSegment.lastIndexOf('.');
    if (dotIndex <= 0) return null;
    const ext = lastSegment.slice(dotIndex).toLowerCase();
    if (!(DIRECT_MEDIA_EXTENSIONS as readonly string[]).includes(ext)) return null;
    return {
      filename: lastSegment.replace(/[^a-zA-Z0-9._-]+/g, '_'),
      extension: ext,
    };
  } catch {
    return null;
  }
}

export function detectSourcePlatform(rawUrl: string): DetectedSourceInfo {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      origin: 'web',
      platform: 'Web Video',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      origin: 'web',
      platform: 'Invalid URL',
      modeLabel: 'Invalid URL',
      supportsQualitySelection: true,
      suggestCookies: false,
      error: 'Enter a valid http:// or https:// video URL.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      origin: 'web',
      platform: 'Unsupported protocol',
      modeLabel: 'Unsupported protocol',
      supportsQualitySelection: false,
      suggestCookies: false,
      error: 'Only http:// and https:// URLs are supported.',
    };
  }

  if (isGoogleDriveFolderUrl(trimmed)) {
    return {
      valid: false,
      origin: 'gdrive',
      platform: 'Google Drive Folder',
      modeLabel: 'Google Drive folder (unsupported)',
      supportsQualitySelection: false,
      suggestCookies: false,
      isGdriveFolder: true,
      error: 'Paste a single Google Drive video file link instead of a folder link.',
    };
  }

  const gdriveFileId = extractGoogleDriveFileId(trimmed);
  if (gdriveFileId) {
    return {
      valid: true,
      origin: 'gdrive',
      platform: 'Google Drive',
      modeLabel: 'Google Drive direct download (+ large-file confirm)',
      supportsQualitySelection: false,
      suggestCookies: false,
      gdriveFileId,
      hint: 'Share setting must be "Anyone with the link" (or select browser cookies if signed in).',
    };
  }

  const direct = getDirectMediaInfo(trimmed);
  if (direct) {
    const extLabel = direct.extension.replace('.', '').toUpperCase();
    return {
      valid: true,
      origin: 'direct',
      platform: `Direct ${extLabel}`,
      modeLabel: 'Direct HTTP media download',
      supportsQualitySelection: false,
      suggestCookies: false,
      directFilename: direct.filename,
      directExtension: direct.extension,
      hint: 'Downloads the original file directly at source resolution.',
    };
  }

  const host = normalizeHostname(parsed.hostname);

  if (isYouTubeUrl(trimmed)) {
    return {
      valid: true,
      origin: 'youtube',
      platform: 'YouTube',
      modeLabel: 'yt-dlp · youtube:player_client=default,mweb,web_safari',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  if (matchesDomain(host, 'vimeo.com')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Vimeo',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  if (matchesDomain(host, 'x.com') || matchesDomain(host, 'twitter.com')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'X / Twitter',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: true,
      hint: 'Select browser cookies if the post requires sign-in or is age-restricted.',
    };
  }

  if (matchesDomain(host, 'tiktok.com')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'TikTok',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  if (matchesDomain(host, 'instagram.com')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Instagram',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: true,
      hint: 'Instagram frequently requires browser cookies for reels and private posts.',
    };
  }

  if (matchesDomain(host, 'twitch.tv')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Twitch',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  if (matchesDomain(host, 'reddit.com') || matchesDomain(host, 'redd.it')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Reddit',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  if (matchesDomain(host, 'facebook.com') || matchesDomain(host, 'fb.watch')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Facebook',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: true,
      hint: 'Select browser cookies if the Facebook video is login-gated.',
    };
  }

  if (matchesDomain(host, 'dailymotion.com') || matchesDomain(host, 'dai.ly')) {
    return {
      valid: true,
      origin: 'web',
      platform: 'Dailymotion',
      modeLabel: 'yt-dlp generic extractor',
      supportsQualitySelection: true,
      suggestCookies: false,
    };
  }

  return {
    valid: true,
    origin: 'web',
    platform: 'Web Video',
    modeLabel: 'yt-dlp generic extractor',
    supportsQualitySelection: true,
    suggestCookies: false,
    hint: `Uses yt-dlp extractor for ${host}. Select browser cookies if login is required.`,
  };
}

export function formatSourceOriginLabel(
  video: Pick<SourceVideo, 'origin' | 'sourcePlatform' | 'sourceUrl' | 'youtubeUrl'>
): string {
  if (video.origin === 'local') return 'Local file';
  if (video.sourcePlatform) return video.sourcePlatform;
  if (video.origin === 'gdrive') return 'Google Drive';
  if (video.origin === 'direct') return 'Direct media';
  if (video.origin === 'web') {
    const candidate = video.sourceUrl || video.youtubeUrl;
    if (candidate) {
      const info = detectSourcePlatform(candidate);
      if (info.valid) return info.platform;
    }
    return 'Web video';
  }
  return 'YouTube';
}

export function deriveMockDownloadFilename(
  projectId: string,
  url: string,
  quality: string,
  range?: string,
  explicitOutput?: string
): string {
  const cleanOutput = (explicitOutput ?? '').trim();
  if (cleanOutput) {
    return /\.(mp4|mov|mkv|webm|m4v)$/i.test(cleanOutput)
      ? cleanOutput
      : `${cleanOutput}.mp4`;
  }

  const info = detectSourcePlatform(url);
  const rangeTag = range ? `_${range.replace(/[:]/g, '')}` : '';
  if (info.origin === 'direct' && info.directFilename) {
    if (!rangeTag) return info.directFilename;
    const dot = info.directFilename.lastIndexOf('.');
    const stem = dot > 0 ? info.directFilename.slice(0, dot) : info.directFilename;
    const ext = dot > 0 ? info.directFilename.slice(dot) : '.mp4';
    return `${stem}${rangeTag}${ext}`;
  }

  if (info.origin === 'gdrive' && info.gdriveFileId) {
    return `gdrive_${info.gdriveFileId.slice(0, 12)}${rangeTag}.mp4`;
  }

  return `${projectId}_${quality}${rangeTag}.mp4`;
}
