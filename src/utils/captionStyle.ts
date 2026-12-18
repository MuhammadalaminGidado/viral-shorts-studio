import type {
  CaptionAlignment,
  CaptionBgStyle,
  CaptionFontWeight,
  HookPosition,
  RenderConfig,
  TextCaseMode,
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
  patch: Partial<RenderConfig>;
}

export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  {
    id: 'creator-bold',
    label: 'Creator Bold',
    patch: {
      font: 'Montserrat',
      fontSize: 64,
      fontWeight: 'black',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 4,
      captionBgStyle: 'shadow',
      letterSpacing: 1,
    },
  },
  {
    id: 'hormozi-gold',
    label: 'Viral Gold',
    patch: {
      font: 'Anton',
      fontSize: 72,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#FACC15',
      outlineColor: '#000000',
      outlineWidth: 5,
      captionBgStyle: 'shadow',
      letterSpacing: 1,
    },
  },
  {
    id: 'boxed-clean',
    label: 'Clean Pill',
    patch: {
      font: 'Plus Jakarta Sans',
      fontSize: 58,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'normal',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 1,
      captionBgStyle: 'box',
      captionBgColor: '#09090B',
      captionBgOpacity: 0.72,
      letterSpacing: 0,
    },
  },
  {
    id: 'editorial-serif',
    label: 'Editorial',
    patch: {
      font: 'Playfair Display',
      fontSize: 60,
      fontWeight: 'bold',
      fontItalic: true,
      textCase: 'normal',
      textColor: '#FEF3C7',
      outlineColor: '#09090B',
      outlineWidth: 2,
      captionBgStyle: 'shadow',
      letterSpacing: 0,
    },
  },
  {
    id: 'tech-mono',
    label: 'Tech Mono',
    patch: {
      font: 'JetBrains Mono',
      fontSize: 52,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'uppercase',
      textColor: '#34D399',
      outlineColor: '#000000',
      outlineWidth: 3,
      captionBgStyle: 'box',
      captionBgColor: '#09090B',
      captionBgOpacity: 0.8,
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

export const TEXT_POSITION_PRESETS: TextPositionPreset[] = [
  { id: 'above-frame', label: 'Above 16:9', alignment: 8, marginV: 120, marginX: 48 },
  { id: 'top-safe', label: 'Top Safe', alignment: 8, marginV: 220, marginX: 48 },
  { id: 'center-overlay', label: 'Center Video', alignment: 5, marginV: 60, marginX: 48 },
  { id: 'lower-third', label: 'Lower Third', alignment: 2, marginV: 420, marginX: 48 },
  { id: 'bottom-safe', label: 'Below 16:9', alignment: 2, marginV: 260, marginX: 48 },
];

export const CAPTION_ALIGNMENT_GRID: Array<{
  alignment: CaptionAlignment;
  shortLabel: string;
  ariaLabel: string;
}> = [
  { alignment: 7, shortLabel: 'TL', ariaLabel: 'Top Left' },
  { alignment: 8, shortLabel: 'TC', ariaLabel: 'Top Center' },
  { alignment: 9, shortLabel: 'TR', ariaLabel: 'Top Right' },
  { alignment: 4, shortLabel: 'ML', ariaLabel: 'Middle Left' },
  { alignment: 5, shortLabel: 'MC', ariaLabel: 'Middle Center' },
  { alignment: 6, shortLabel: 'MR', ariaLabel: 'Middle Right' },
  { alignment: 1, shortLabel: 'BL', ariaLabel: 'Bottom Left' },
  { alignment: 2, shortLabel: 'BC', ariaLabel: 'Bottom Center' },
  { alignment: 3, shortLabel: 'BR', ariaLabel: 'Bottom Right' },
];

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

export function resolveCaptionStyle(config: Partial<RenderConfig>): ResolvedCaptionStyle {
  const font = config.font || 'Helvetica Neue';
  return {
    font,
    cssFontFamily: resolveFontCssFamily(font),
    fontSize: clampNum(config.fontSize ?? 64, 24, 120),
    fontWeight: config.fontWeight ?? 'bold',
    fontItalic: Boolean(config.fontItalic),
    textCase: config.textCase ?? 'normal',
    textColor: normalizeHex(config.textColor, '#FFFFFF'),
    outlineColor: normalizeHex(config.outlineColor, '#000000'),
    outlineWidth: clampNum(config.outlineWidth ?? 3, 0, 8),
    captionBgStyle: config.captionBgStyle ?? 'box',
    captionBgColor: normalizeHex(config.captionBgColor, '#000000'),
    captionBgOpacity: clampFloat(config.captionBgOpacity ?? 0.65, 0, 1),
    letterSpacing: clampNum(config.letterSpacing ?? 0, -2, 10),
    captionAlignment: isValidAlignment(config.captionAlignment)
      ? config.captionAlignment
      : 8,
    captionMarginTop: clampNum(config.captionMarginTop ?? 120, 20, 620),
    captionMarginX: clampNum(config.captionMarginX ?? 48, 16, 260),
    hookPosition: config.hookPosition ?? 'center',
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

function isValidAlignment(v: unknown): v is CaptionAlignment {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 9;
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
