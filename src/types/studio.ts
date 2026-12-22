export type VideoQuality = '720p' | '1080p' | '2k' | '4k';
export type ShortRenderQuality = '1080p' | '2k';
export type BackgroundMode = 'blur' | 'solid' | 'image';
export type LogoPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center';

/** ASS 9-point subtitle alignment: 7/8/9 top, 4/5/6 middle, 1/2/3 bottom */
export type CaptionAlignment = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type CaptionFontWeight = 'normal' | 'bold' | 'black';
export type TextCaseMode = 'normal' | 'uppercase' | 'lowercase';
export type CaptionBgStyle = 'none' | 'shadow' | 'box';
export type HookPosition = 'auto' | 'top' | 'center' | 'bottom';

export interface TextStyleConfig {
  font: string;
  fontSize: number;
  fontWeight: CaptionFontWeight;
  fontItalic: boolean;
  textCase: TextCaseMode;
  textColor: string;
  outlineColor: string;
  outlineWidth: number;
  bgStyle: CaptionBgStyle;
  bgColor: string;
  bgOpacity: number;
  letterSpacing: number;
  alignment: CaptionAlignment;
  marginV: number;
  marginX: number;
}

export type AssetCategory = 'logo' | 'overlay' | 'bgImage' | 'hookImage' | 'bgm';
export type AssetScope = 'project' | 'shared';

export type WorkspaceTab = 'source' | 'analysis' | 'studio' | 'assets' | 'outputs';

export type BrowserCookieSource = '' | 'chrome' | 'safari' | 'firefox' | 'edge' | 'brave';

export interface SourceVideo {
  id: string;
  filename: string;
  relativePath: string;
  resolution: string;
  quality: VideoQuality;
  durationSeconds: number;
  durationFormatted: string;
  sizeMb: number;
  thumbnailUrl: string;
  youtubeUrl?: string;
  sourceUrl?: string;
  sourcePlatform?: string;
  origin?: 'youtube' | 'gdrive' | 'web' | 'direct' | 'local';
  localDiskPath?: string;
  localPreviewUrl?: string;
  downloadedAt: string;
}

export interface LocalSourceUploadRequest {
  file?: File;
  filename: string;
  resolution: string;
  quality: VideoQuality;
  durationSeconds: number;
  sizeMb: number;
  thumbnailDataUrl: string;
  localDiskPath?: string;
}

export type ThumbnailSource = 'start' | 'custom-timestamp' | 'upload';

export interface ThumbnailDimensions {
  width: number;
  height: number;
}

export interface ViralClip {
  id: string;
  rank: number;
  title: string;
  tagline?: string; // 1-sentence punchy summary explaining why viewers care
  range: string; // MM:SS-MM:SS
  duration: number; // 15-55s
  viralScore: number; // 0-100
  hookMechanism: string;
  hookCaption: string; // 3-8 words spoiler-free opening hook
  transcriptExcerpt?: string;
  thumbnailUrl?: string;
  thumbnailPath?: string;
  thumbnailTimestamp?: number;
  thumbnailSource?: ThumbnailSource;
  thumbnailDimensions?: ThumbnailDimensions;
}

export interface SrtCue {
  index: number;
  startTime: string; // HH:MM:SS,mmm
  endTime: string; // HH:MM:SS,mmm
  text: string;
}

export interface ClipCaptionBundle {
  clipId: string;
  range: string;
  srtContent: string;
  title: string;
  description: string;
  hashtags: string[];
  updatedAt: string;
  savedPath?: string;
}

export interface AssetItem {
  id: string;
  name: string;
  originalFilename: string;
  category: AssetCategory;
  scope: AssetScope;
  relativePath: string; // e.g. assets/logo.png or _shared_assets/channel.png
  previewUrl: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSeconds?: number;
  createdAt: string;
}

export interface TimedOverlay {
  id: string;
  assetId: string;
  path: string;
  name: string;
  previewUrl: string;
  start: number; // seconds
  end: number; // seconds
}

export interface RenderConfig {
  sourceVideoId: string;
  sourcePath: string;
  range: string; // MM:SS-MM:SS
  quality: ShortRenderQuality;
  hookText: string;
  introMode: 'timestamp' | 'image';
  hookAt: string; // MM:SS or seconds string
  hookImageAssetId?: string;
  hookImagePath?: string;
  bgMode: BackgroundMode;
  bgColor: string;
  bgImageAssetId?: string;
  bgImagePath?: string;
  /** Video width scale percentage inside the 9:16 frame (50-200, default 100) */
  videoScale?: number;
  /** Vertical offset percentage inside the 9:16 frame (-35 to +35, default 0) */
  videoOffsetY?: number;
  font: string;
  fontSize: number;
  captionMarginTop: number;
  fontWeight?: CaptionFontWeight;
  fontItalic?: boolean;
  textCase?: TextCaseMode;
  textColor?: string;
  outlineColor?: string;
  outlineWidth?: number;
  captionBgStyle?: CaptionBgStyle;
  captionBgColor?: string;
  captionBgOpacity?: number;
  letterSpacing?: number;
  captionAlignment?: CaptionAlignment;
  captionMarginX?: number;
  hookPosition?: HookPosition;
  /** Independent style & BG-band placement for the 0-3s opening hook caption */
  hookStyle?: Partial<TextStyleConfig>;
  /** Toggle whether the 0-3s opening hook caption is burned into the preview and video */
  showHookCaption?: boolean;
  /** Keep the opening hook caption visible permanently for the full video duration instead of hiding after 3s */
  permanentHookCaption?: boolean;
  /** Toggle whether 3s+ dialogue subtitles are burned into the preview and video */
  showSubtitles?: boolean;
  /** Exact timestamp range the current srtContent was generated for (MM:SS-MM:SS) */
  srtRange?: string;
  srtContent: string;
  logoAssetId?: string;
  logoPath?: string;
  logoPos: LogoPosition;
  logoWidth: number;
  logoOpacity: number;
  overlays: TimedOverlay[];
  bgmAssetId?: string;
  bgmPath?: string;
  bgmDb: number;
  youtubeTitle: string;
  youtubeDescription: string;
  hashtags: string[];
  thumbnailUrl?: string;
  thumbnailPath?: string;
  thumbnailTimestamp?: number;
  thumbnailSource?: ThumbnailSource;
}

export interface RenderJob {
  id: string;
  projectId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  stage: string;
  logs: string[];
  outputClipId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutputClip {
  id: string;
  filename: string;
  videoPath: string;
  thumbnailPath: string;
  thumbnailUrl: string;
  videoUrl?: string;
  resolution: '1080x1920' | '1440x2560';
  quality: ShortRenderQuality;
  durationSeconds: number;
  range: string;
  hookText: string;
  youtubeTitle: string;
  youtubeDescription: string;
  hashtags: string[];
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  slug: string;
  title: string;
  youtubeUrl: string;
  folderPath: string; // ~/Desktop/shorts_projects/<slug>
  thumbnailUrl: string;
  sourceResolution: string;
  clipCount: number;
  outputCount: number;
  assetCount: number;
  updatedAt: string;
}

export interface ProjectData extends ProjectSummary {
  transcript: string;
  transcriptPath?: string;
  viralMomentsJsonPath?: string;
  viralMomentsMdPath?: string;
  sources: SourceVideo[];
  analyzedClips: ViralClip[];
  captionsByClip: Record<string, ClipCaptionBundle>;
  assets: AssetItem[];
  outputs: OutputClip[];
  savedRenderConfig: RenderConfig;
}

export interface DownloadRequest {
  url: string;
  quality: VideoQuality;
  range?: string;
  output?: string;
  cookiesBrowser?: BrowserCookieSource;
}

export interface DownloadPreviewInfo {
  url?: string;
  filename: string;
  sizeBytes: number | null;
  sizeEstimated?: boolean;
  fileType: string;
  platform?: string;
  origin?: SourceVideo['origin'];
  mimeType?: string;
  note?: string;
}

export interface CreateProjectRequest {
  title: string;
  youtubeUrl: string;
  slug?: string;
}

export interface AnalyzeClipsRequest {
  youtubeUrl?: string;
  transcript: string;
  projectTitle?: string;
  bypassCache?: boolean;
}

export interface GenerateCaptionsRequest {
  clipRange: string;
  clipTitle: string;
  hookCaption: string;
  transcriptContext: string;
  bypassCache?: boolean;
  strictRange?: boolean;
  padSeconds?: number;
}
