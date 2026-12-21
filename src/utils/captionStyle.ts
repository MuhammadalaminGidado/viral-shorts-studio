import type {
  CaptionAlignment,
  CaptionBgStyle,
  CaptionFontWeight,
  HookPosition,
  RenderConfig,
  TextCaseMode,
  TextStyleConfig,
} from '../types/studio';

export interface StudioFontOption {
  name: string;
  category: 'Impact & Display' | 'Modern Sans' | 'Editorial Serif' | 'Monospace';
  cssFamily: string;
}

export const STUDIO_FONT_CATALOG: StudioFontOption[] = [
  // Impact & Display
  { name: 'Anton', category: 'Impact & Display', cssFamily: '"Anton", Impact, sans-serif' },
  { name: 'Bebas Neue', category: 'Impact & Display', cssFamily: '"Bebas Neue", Impact, sans-serif' },
  { name: 'Oswald', category: 'Impact & Display', cssFamily: '"Oswald", sans-serif' },
  { name: 'Archivo Black', category: 'Impact & Display', cssFamily: '"Archivo Black", Impact, sans-serif' },
  { name: 'Barlow Condensed', category: 'Impact & Display', cssFamily: '"Barlow Condensed", sans-serif' },
  { name: 'Impact', category: 'Impact & Display', cssFamily: 'Impact, "Anton", sans-serif' },

  // Modern Sans
  { name: 'Helvetica Neue', category: 'Modern Sans', cssFamily: '"Plus Jakarta Sans", "Helvetica Neue", Arial, sans-serif' },
  { name: 'Plus Jakarta Sans', category: 'Modern Sans', cssFamily: '"Plus Jakarta Sans", sans-serif' },
  { name: 'Montserrat', category: 'Modern Sans', cssFamily: '"Montserrat", sans-serif' },
  { name: 'Poppins', category: 'Modern Sans', cssFamily: '"Poppins", sans-serif' },
  { name: 'Manrope', category: 'Modern Sans', cssFamily: '"Manrope", sans-serif' },
  { name: 'Outfit', category: 'Modern Sans', cssFamily: '"Outfit", sans-serif' },
  { name: 'DM Sans', category: 'Modern Sans', cssFamily: '"DM Sans", sans-serif' },
  { name: 'Sora', category: 'Modern Sans', cssFamily: '"Sora", sans-serif' },
  { name: 'Rubik', category: 'Modern Sans', cssFamily: '"Rubik", sans-serif' },
  { name: 'Arial', category: 'Modern Sans', cssFamily: 'Arial, Helvetica, sans-serif' },

  // Editorial Serif
  { name: 'Playfair Display', category: 'Editorial Serif', cssFamily: '"Playfair Display", Georgia, serif' },
  { name: 'Fraunces', category: 'Editorial Serif', cssFamily: '"Fraunces", Georgia, serif' },
  { name: 'Cinzel', category: 'Editorial Serif', cssFamily: '"Cinzel", Georgia, serif' },
  { name: 'Lora', category: 'Editorial Serif', cssFamily: '"Lora", Georgia, serif' },

  // Monospace
  { name: 'JetBrains Mono', category: 'Monospace', cssFamily: '"JetBrains Mono", monospace' },
  { name: 'Space Mono', category: 'Monospace', cssFamily: '"Space Mono", monospace' },
];

export const TEXT_COLOR_SWATCHES: Array<{ label: string; hex: string }> = [
  { label: 'Pure White', hex: '#FFFFFF' },
  { label: 'Creator Gold', hex: '#FACC15' },
  { label: 'Studio Amber', hex: '#F59E0B' },
  { label: 'Electric Cyan', hex: '#22D3EE' },
  { label: 'Mint Green', hex: '#34D399' },
  { label: 'Coral Red', hex: '#FB7185' },
];

export interface CaptionStylePreset {
  id: string;
  label: string;
  style: Partial<TextStyleConfig>;
}

export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  {
    id: 'creator-bold',
    label: 'Creator Bold',
    style: {
      font: 'Montserrat',
      fontSize: 64,
      fontWeight: 'black',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 4,
      bgStyle: 'shadow',
      letterSpacing: 1,
    },
  },
  {
    id: 'hormozi-gold',
    label: 'Viral Gold',
    style: {
      font: 'Anton',
      fontSize: 72,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#FACC15',
      outlineColor: '#000000',
      outlineWidth: 5,
      bgStyle: 'shadow',
      letterSpacing: 1,
    },
  },
  {
    id: 'boxed-clean',
    label: 'Clean Pill',
    style: {
      font: 'Plus Jakarta Sans',
      fontSize: 58,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'normal',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 1,
      bgStyle: 'box',
      bgColor: '#09090B',
      bgOpacity: 0.72,
      letterSpacing: 0,
    },
  },
  {
    id: 'editorial-serif',
    label: 'Editorial',
    style: {
      font: 'Playfair Display',
      fontSize: 60,
      fontWeight: 'bold',
      fontItalic: true,
      textCase: 'normal',
      textColor: '#FEF3C7',
      outlineColor: '#09090B',
      outlineWidth: 2,
      bgStyle: 'shadow',
      letterSpacing: 0,
    },
  },
  {
    id: 'tech-mono',
    label: 'Tech Mono',
    style: {
      font: 'JetBrains Mono',
      fontSize: 52,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#34D399',
      outlineColor: '#000000',
      outlineWidth: 3,
      bgStyle: 'box',
      bgColor: '#09090B',
      bgOpacity: 0.8,
      letterSpacing: 1,
    },
  },
];

export interface TextPositionPreset {
  id: string;
  label: string;
  alignment: CaptionAlignment;
  marginV: number;
  marginX: number;
}

export const BG_BAND_HEIGHT_PX = 656; // (1920 - 608) / 2 at 1080x1920 centered 16:9 frame
export const CONTENT_FRAME_HEIGHT_PCT = (608 / 1920) * 100; // 31.67%
export const BG_BAND_HEIGHT_PCT = (BG_BAND_HEIGHT_PX / 1920) * 100; // 34.17%

export function getMaxBgCaptionMargin(fontSize: number): number {
  const safeFont = Number.isFinite(fontSize) ? Math.max(24, Math.min(120, fontSize)) : 64;
  return Math.max(80, Math.min(460, BG_BAND_HEIGHT_PX - Math.round(safeFont * 2.6)));
}

export function clampAlignmentToBg(alignment: unknown): CaptionAlignment {
  if (typeof alignment !== 'number' || !Number.isInteger(alignment)) return 8;
  // Never allow middle row (4, 5, 6) over the centered 16:9 video content
  if (alignment === 4) return 7;
  if (alignment === 5) return 8;
  if (alignment === 6) return 9;
  if (alignment >= 1 && alignment <= 9) return alignment as CaptionAlignment;
  return 8;
}

export const TEXT_POSITION_PRESETS: TextPositionPreset[] = [
  { id: 'top-edge', label: 'Top Edge', alignment: 8, marginV: 80, marginX: 48 },
  { id: 'top-safe', label: 'Top Balanced', alignment: 8, marginV: 220, marginX: 48 },
  { id: 'above-frame', label: 'Above 16:9', alignment: 8, marginV: 380, marginX: 48 },
  { id: 'below-frame', label: 'Below 16:9', alignment: 2, marginV: 380, marginX: 48 },
  { id: 'bottom-safe', label: 'Bottom Safe', alignment: 2, marginV: 220, marginX: 48 },
];

// Top and bottom background bands only (no middle row overlapping 16:9 content)
export const CAPTION_ALIGNMENT_GRID: Array<{
  alignment: CaptionAlignment;
  shortLabel: string;
  ariaLabel: string;
  band: 'top' | 'bottom';
}> = [
  { alignment: 7, shortLabel: 'TL', ariaLabel: 'Top Left', band: 'top' },
  { alignment: 8, shortLabel: 'TC', ariaLabel: 'Top Center', band: 'top' },
  { alignment: 9, shortLabel: 'TR', ariaLabel: 'Top Right', band: 'top' },
  { alignment: 1, shortLabel: 'BL', ariaLabel: 'Bottom Left', band: 'bottom' },
  { alignment: 2, shortLabel: 'BC', ariaLabel: 'Bottom Center', band: 'bottom' },
  { alignment: 3, shortLabel: 'BR', ariaLabel: 'Bottom Right', band: 'bottom' },
];

export interface ResolvedTextStyle extends TextStyleConfig {
  cssFontFamily: string;
}

export interface ResolvedCaptionStyle {
  font: string;
  cssFontFamily: string;
  fontSize: number;
  fontWeight: CaptionFontWeight;
  fontItalic: boolean;
  textCase: TextCaseMode;
  textColor: string;
  outlineColor: string;
  outlineWidth: number;
  captionBgStyle: CaptionBgStyle;
  captionBgColor: string;
  captionBgOpacity: number;
  letterSpacing: number;
  captionAlignment: CaptionAlignment;
  captionMarginTop: number;
  captionMarginX: number;
  hookPosition: HookPosition;
}

export function resolveFontCssFamily(fontName: string): string {
  const match = STUDIO_FONT_CATALOG.find(
    (item) => item.name.toLowerCase() === (fontName || '').trim().toLowerCase()
  );
  if (match) return match.cssFamily;
  return `"${fontName || 'Plus Jakarta Sans'}", sans-serif`;
}

export function resolveTextStyle(
  input: Partial<TextStyleConfig>,
  fallback?: Partial<TextStyleConfig>
): ResolvedTextStyle {
  const merged = { ...fallback, ...input };
  const font = merged.font || 'Helvetica Neue';
  const fontSize = clampNum(merged.fontSize ?? 64, 24, 120);
  const maxBgMargin = getMaxBgCaptionMargin(fontSize);

  return {
    font,
    cssFontFamily: resolveFontCssFamily(font),
    fontSize,
    fontWeight: merged.fontWeight ?? 'bold',
    fontItalic: Boolean(merged.fontItalic),
    textCase: merged.textCase ?? 'normal',
    textColor: normalizeHex(merged.textColor, '#FFFFFF'),
    outlineColor: normalizeHex(merged.outlineColor, '#000000'),
    outlineWidth: clampNum(merged.outlineWidth ?? 3, 0, 8),
    bgStyle: merged.bgStyle ?? 'box',
    bgColor: normalizeHex(merged.bgColor, '#000000'),
    bgOpacity: clampFloat(merged.bgOpacity ?? 0.65, 0, 1),
    letterSpacing: clampNum(merged.letterSpacing ?? 0, -2, 10),
    alignment: clampAlignmentToBg(merged.alignment),
    marginV: clampNum(merged.marginV ?? 120, 24, maxBgMargin),
    marginX: clampNum(merged.marginX ?? 48, 16, 260),
  };
}

export function configToSubtitleTextStyle(config: Partial<RenderConfig>): TextStyleConfig {
  const r = resolveTextStyle({
    font: config.font,
    fontSize: config.fontSize,
    fontWeight: config.fontWeight,
    fontItalic: config.fontItalic,
    textCase: config.textCase,
    textColor: config.textColor,
    outlineColor: config.outlineColor,
    outlineWidth: config.outlineWidth,
    bgStyle: config.captionBgStyle,
    bgColor: config.captionBgColor,
    bgOpacity: config.captionBgOpacity,
    letterSpacing: config.letterSpacing,
    alignment: config.captionAlignment,
    marginV: config.captionMarginTop,
    marginX: config.captionMarginX,
  });
  return {
    font: r.font,
    fontSize: r.fontSize,
    fontWeight: r.fontWeight,
    fontItalic: r.fontItalic,
    textCase: r.textCase,
    textColor: r.textColor,
    outlineColor: r.outlineColor,
    outlineWidth: r.outlineWidth,
    bgStyle: r.bgStyle,
    bgColor: r.bgColor,
    bgOpacity: r.bgOpacity,
    letterSpacing: r.letterSpacing,
    alignment: r.alignment,
    marginV: r.marginV,
    marginX: r.marginX,
  };
}

export function textStyleToSubtitlePatch(patch: Partial<TextStyleConfig>): Partial<RenderConfig> {
  const out: Partial<RenderConfig> = {};
  if (patch.font !== undefined) out.font = patch.font;
  if (patch.fontSize !== undefined) out.fontSize = patch.fontSize;
  if (patch.fontWeight !== undefined) out.fontWeight = patch.fontWeight;
  if (patch.fontItalic !== undefined) out.fontItalic = patch.fontItalic;
  if (patch.textCase !== undefined) out.textCase = patch.textCase;
  if (patch.textColor !== undefined) out.textColor = patch.textColor;
  if (patch.outlineColor !== undefined) out.outlineColor = patch.outlineColor;
  if (patch.outlineWidth !== undefined) out.outlineWidth = patch.outlineWidth;
  if (patch.bgStyle !== undefined) out.captionBgStyle = patch.bgStyle;
  if (patch.bgColor !== undefined) out.captionBgColor = patch.bgColor;
  if (patch.bgOpacity !== undefined) out.captionBgOpacity = patch.bgOpacity;
  if (patch.letterSpacing !== undefined) out.letterSpacing = patch.letterSpacing;
  if (patch.alignment !== undefined) out.captionAlignment = patch.alignment;
  if (patch.marginV !== undefined) out.captionMarginTop = patch.marginV;
  if (patch.marginX !== undefined) out.captionMarginX = patch.marginX;
  return out;
}

export function resolveSubtitleStyle(config: Partial<RenderConfig>): ResolvedTextStyle {
  return resolveTextStyle(configToSubtitleTextStyle(config));
}

export function resolveHookStyle(config: Partial<RenderConfig>): ResolvedTextStyle {
  const sub = configToSubtitleTextStyle(config);
  const legacyAlign: CaptionAlignment =
    config.hookPosition === 'bottom'
      ? 2
      : config.hookPosition === 'auto'
        ? sub.alignment
        : 8;

  const fallback: TextStyleConfig = {
    ...sub,
    alignment: legacyAlign,
  };

  // Preserve explicit hookStyle values while keeping fallback defaults & BG-band safety
  const explicit = config.hookStyle ?? {};
  const cleanedExplicit: Partial<TextStyleConfig> = {};
  for (const [k, v] of Object.entries(explicit)) {
    if (v !== undefined) {
      (cleanedExplicit as Record<string, unknown>)[k] = v;
    }
  }
  return resolveTextStyle(cleanedExplicit, fallback);
}

export function resolveCaptionStyle(config: Partial<RenderConfig>): ResolvedCaptionStyle {
  const sub = resolveSubtitleStyle(config);
  const rawHook = config.hookPosition;
  const hookPosition: HookPosition =
    rawHook === 'bottom' || rawHook === 'auto' ? rawHook : 'top';

  return {
    font: sub.font,
    cssFontFamily: sub.cssFontFamily,
    fontSize: sub.fontSize,
    fontWeight: sub.fontWeight,
    fontItalic: sub.fontItalic,
    textCase: sub.textCase,
    textColor: sub.textColor,
    outlineColor: sub.outlineColor,
    outlineWidth: sub.outlineWidth,
    captionBgStyle: sub.bgStyle,
    captionBgColor: sub.bgColor,
    captionBgOpacity: sub.bgOpacity,
    letterSpacing: sub.letterSpacing,
    captionAlignment: sub.alignment,
    captionMarginTop: sub.marginV,
    captionMarginX: sub.marginX,
    hookPosition,
  };
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function clampFloat(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val * 100) / 100));
}

export function normalizeHex(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '').trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return fallback;
}

export function applyTextCase(text: string, mode: TextCaseMode): string {
  if (mode === 'uppercase') return text.toUpperCase();
  if (mode === 'lowercase') return text.toLowerCase();
  return text;
}

/**
 * Converts a #RRGGBB hex string + opacity (0..1) into ASS hex format &HAABBGGRR.
 * In ASS subtitles, alpha 00 is opaque and FF is fully transparent.
 */
export function hexToAssColor(hex: string, opacity: number = 1): string {
  const safe = normalizeHex(hex, '#FFFFFF');
  const r = safe.slice(1, 3);
  const g = safe.slice(3, 5);
  const b = safe.slice(5, 7);
  const clampedOpacity = clampFloat(opacity, 0, 1);
  const alphaByte = Math.round((1 - clampedOpacity) * 255)
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
  return `&H${alphaByte}${b}${g}${r}`;
}

export function hexWithAlphaRgba(hex: string, opacity: number): string {
  const safe = normalizeHex(hex, '#000000');
  const r = Number.parseInt(safe.slice(1, 3), 16);
  const g = Number.parseInt(safe.slice(3, 5), 16);
  const b = Number.parseInt(safe.slice(5, 7), 16);
  const a = clampFloat(opacity, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function getHorizontalAlignFromAss(
  alignment: CaptionAlignment
): 'left' | 'center' | 'right' {
  if (alignment === 1 || alignment === 4 || alignment === 7) return 'left';
  if (alignment === 3 || alignment === 6 || alignment === 9) return 'right';
  return 'center';
}

export function getVerticalZoneFromAss(
  alignment: CaptionAlignment
): 'top' | 'middle' | 'bottom' {
  if (alignment >= 7) return 'top';
  if (alignment >= 4) return 'middle';
  return 'bottom';
}
