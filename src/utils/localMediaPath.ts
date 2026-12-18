import path from 'node:path';

export const ALLOWED_LOCAL_MEDIA_EXTENSIONS = new Set([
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
]);

export function stripSurroundingQuotes(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function expandUserHome(rawPath: string, homeDir: string): string {
  if (rawPath === '~') return homeDir;
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

export function getAllowedMediaRoots(
  homeDir: string,
  cwd: string,
  envRoots?: string
): string[] {
  const configured = (envRoots ?? '')
    .split(',')
    .map((entry) => stripSurroundingQuotes(entry))
    .filter(Boolean)
    .map((entry) => path.resolve(expandUserHome(entry, homeDir)));

  if (configured.length > 0) {
    return configured;
  }

  return [
    path.resolve(homeDir, 'Desktop'),
    path.resolve(homeDir, 'Downloads'),
    path.resolve(homeDir, 'Movies'),
    path.resolve(homeDir, 'Videos'),
    path.resolve(homeDir, 'Documents'),
    path.resolve(cwd),
  ];
}

export function isPathInsideRoots(
  targetPath: string,
  roots: string[],
  platform: NodeJS.Platform = process.platform
): boolean {
  const normalizedTarget =
    platform === 'win32' ? path.resolve(targetPath).toLowerCase() : path.resolve(targetPath);

  return roots.some((root) => {
    const normalizedRoot =
      platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root);
    const rootWithSep = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : `${normalizedRoot}${path.sep}`;
    return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(rootWithSep);
  });
}

export function resolveConfinedLocalMediaPath(
  inputPath: string,
  opts: {
    homeDir: string;
    cwd: string;
    envRoots?: string;
    platform?: NodeJS.Platform;
  }
):
  | { ok: true; resolvedPath: string; extension: string; allowedRoots: string[] }
  | { ok: false; error: string } {
  const cleaned = stripSurroundingQuotes(inputPath);
  if (!cleaned) {
    return { ok: false, error: 'Local disk path is required.' };
  }
  if (cleaned.includes('\0')) {
    return { ok: false, error: 'Local disk path contains invalid characters.' };
  }

  const expanded = expandUserHome(cleaned, opts.homeDir);
  if (!path.isAbsolute(expanded)) {
    return {
      ok: false,
      error: 'Enter an absolute local disk path (for example ~/Desktop/clipping_content/video.mp4).',
    };
  }

  const resolvedPath = path.resolve(expanded);
  const extension = path.extname(resolvedPath).toLowerCase();
  if (!ALLOWED_LOCAL_MEDIA_EXTENSIONS.has(extension)) {
    return {
      ok: false,
      error: `Unsupported media extension "${extension || 'none'}". Use MP4, MOV, MKV, WebM, MP3, WAV, or M4A.`,
    };
  }

  const allowedRoots = getAllowedMediaRoots(opts.homeDir, opts.cwd, opts.envRoots);
  if (!isPathInsideRoots(resolvedPath, allowedRoots, opts.platform)) {
    return {
      ok: false,
      error:
        'Local disk path must be inside your Desktop, Downloads, Movies, Videos, Documents, or project workspace folder (or set LOCAL_MEDIA_ROOTS).',
    };
  }

  return {
    ok: true,
    resolvedPath,
    extension,
    allowedRoots,
  };
}
