import type { ReactNode } from 'react';
import type {
  CaptionBgStyle,
  CaptionFontWeight,
  TextCaseMode,
  TextStyleConfig,
} from '../types/studio';
import {
  CAPTION_ALIGNMENT_GRID,
  CAPTION_STYLE_PRESETS,
  STUDIO_FONT_CATALOG,
  TEXT_COLOR_SWATCHES,
  TEXT_POSITION_PRESETS,
  getMaxBgCaptionMargin,
  type ResolvedTextStyle,
} from '../utils/captionStyle';

const FONT_CATEGORIES = [
  'Impact & Display',
  'Modern Sans',
  'Editorial Serif',
  'Monospace',
] as const;

interface TextStyleEditorProps {
  idPrefix: 'hook' | 'sub';
  value: ResolvedTextStyle;
  onChange: (patch: Partial<TextStyleConfig>) => void;
  actionButton?: ReactNode;
}

export function TextStyleEditor({
  idPrefix,
  value,
  onChange,
  actionButton,
}: TextStyleEditorProps) {
  const maxMargin = getMaxBgCaptionMargin(value.fontSize);

  return (
    <div className="space-y-4">
      {/* Quick Presets + Sync Action */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {CAPTION_STYLE_PRESETS.map((preset) => {
            const isActive =
              value.font === preset.style.font &&
              value.textColor.toUpperCase() ===
                (preset.style.textColor ?? '').toUpperCase() &&
              value.bgStyle === (preset.style.bgStyle ?? value.bgStyle);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange(preset.style)}
                className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        {actionButton ? <div className="shrink-0">{actionButton}</div> : null}
      </div>

      {/* Font, Size, Tracking */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <div className="sm:col-span-6">
          <label
            htmlFor={`${idPrefix}-font`}
            className="block text-xs font-medium text-zinc-300 mb-1.5"
          >
            Font Family ({STUDIO_FONT_CATALOG.length})
          </label>
          <select
            id={`${idPrefix}-font`}
            value={value.font}
            onChange={(e) => onChange({ font: e.target.value })}
            style={{ fontFamily: value.cssFontFamily }}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
          >
            {FONT_CATEGORIES.map((category) => (
              <optgroup key={category} label={category}>
                {STUDIO_FONT_CATALOG.filter((f) => f.category === category).map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3">
          <label
            htmlFor={`${idPrefix}-font-size`}
            className="block text-xs font-medium text-zinc-300 mb-1.5 whitespace-nowrap"
          >
            Size (px)
          </label>
          <input
            id={`${idPrefix}-font-size`}
            type="number"
            min={24}
            max={120}
            value={value.fontSize}
            onChange={(e) =>
              onChange({ fontSize: Number.parseInt(e.target.value || '64', 10) })
            }
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 tabular-nums focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-3">
          <div className="flex justify-between text-xs font-medium text-zinc-300 mb-1.5">
            <label htmlFor={`${idPrefix}-letter-spacing`}>Tracking</label>
            <span className="font-mono text-zinc-400 tabular-nums">
              {value.letterSpacing}px
            </span>
          </div>
          <input
            id={`${idPrefix}-letter-spacing`}
            type="range"
            min={-2}
            max={10}
            step={1}
            value={value.letterSpacing}
            onChange={(e) =>
              onChange({ letterSpacing: Number.parseInt(e.target.value, 10) })
            }
            className="mt-2 w-full accent-amber-500"
          />
        </div>
      </div>

      {/* Weight, Italic, Casing */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
        <div className="sm:col-span-5">
          <span className="block text-xs font-medium text-zinc-300 mb-1.5">
            Weight & Style
          </span>
          <div className="flex items-center gap-1.5">
            <div className="grid grid-cols-3 flex-1 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              {(['normal', 'bold', 'black'] as CaptionFontWeight[]).map((weight) => (
                <button
                  key={weight}
                  type="button"
                  onClick={() => onChange({ fontWeight: weight })}
                  className={`rounded py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                    value.fontWeight === weight
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {weight}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={value.fontItalic}
              onClick={() => onChange({ fontItalic: !value.fontItalic })}
              className={`rounded-md border px-3 py-1.5 text-xs font-semibold italic transition-colors whitespace-nowrap shrink-0 ${
                value.fontItalic
                  ? 'border-amber-500 bg-amber-500 text-zinc-950'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
              }`}
            >
              Italic
            </button>
          </div>
        </div>

        <div className="sm:col-span-7">
          <span className="block text-xs font-medium text-zinc-300 mb-1.5">
            Text Casing
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
            {(
              [
                { id: 'normal', label: 'As Typed' },
                { id: 'uppercase', label: 'UPPERCASE' },
                { id: 'lowercase', label: 'lowercase' },
              ] as Array<{ id: TextCaseMode; label: string }>
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChange({ textCase: c.id })}
                className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  value.textCase === c.id
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Text Color + Outline */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
        <div className="sm:col-span-6 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-text-color-hex`}
              className="text-xs font-medium text-zinc-300"
            >
              Text Color
            </label>
            <div className="flex items-center gap-1.5">
              {TEXT_COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  aria-label={`Set ${idPrefix === 'hook' ? 'caption' : 'subtitle'} color ${swatch.label}`}
                  onClick={() => onChange({ textColor: swatch.hex })}
                  className={`h-5 w-5 rounded border transition-transform ${
                    value.textColor.toUpperCase() === swatch.hex
                      ? 'border-amber-400 scale-110'
                      : 'border-zinc-700 hover:border-zinc-500'
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <label htmlFor={`${idPrefix}-text-color-picker`} className="sr-only">
              Text color picker
            </label>
            <input
              id={`${idPrefix}-text-color-picker`}
              type="color"
              value={value.textColor}
              onChange={(e) => onChange({ textColor: e.target.value.toUpperCase() })}
              className="h-9 w-10 shrink-0 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
            />
            <input
              id={`${idPrefix}-text-color-hex`}
              type="text"
              value={value.textColor}
              onChange={(e) => onChange({ textColor: e.target.value })}
              className="min-w-0 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="sm:col-span-6 min-w-0 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor={`${idPrefix}-outline-color-hex`}
              className="font-medium text-zinc-300"
            >
              Stroke / Outline
            </label>
            <span className="font-mono text-zinc-400 tabular-nums">
              {value.outlineWidth}px
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <label htmlFor={`${idPrefix}-outline-color-picker`} className="sr-only">
              Outline color picker
            </label>
            <input
              id={`${idPrefix}-outline-color-picker`}
              type="color"
              value={value.outlineColor}
              onChange={(e) => onChange({ outlineColor: e.target.value.toUpperCase() })}
              className="h-9 w-10 shrink-0 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
            />
            <input
              id={`${idPrefix}-outline-color-hex`}
              type="text"
              value={value.outlineColor}
              onChange={(e) => onChange({ outlineColor: e.target.value })}
              className="w-20 shrink-0 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
            <input
              aria-label="Outline stroke width"
              type="range"
              min={0}
              max={8}
              step={1}
              value={value.outlineWidth}
              onChange={(e) =>
                onChange({ outlineWidth: Number.parseInt(e.target.value, 10) })
              }
              className="min-w-[60px] flex-1 accent-amber-500"
            />
          </div>
        </div>
      </div>

      {/* Text Backdrop */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
        <div className="sm:col-span-5">
          <span className="block text-xs font-medium text-zinc-300 mb-1.5">
            Text Backdrop
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
            {(
              [
                { id: 'none', label: 'None' },
                { id: 'shadow', label: 'Shadow' },
                { id: 'box', label: 'Box' },
              ] as Array<{ id: CaptionBgStyle; label: string }>
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => onChange({ bgStyle: mode.id })}
                className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  value.bgStyle === mode.id
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {value.bgStyle === 'box' ? (
          <div className="sm:col-span-7 flex items-center gap-2.5">
            <label htmlFor={`${idPrefix}-bg-color`} className="sr-only">
              Backdrop box color
            </label>
            <input
              id={`${idPrefix}-bg-color`}
              type="color"
              value={value.bgColor}
              onChange={(e) => onChange({ bgColor: e.target.value.toUpperCase() })}
              className="h-9 w-11 cursor-pointer rounded border border-zinc-800 bg-zinc-950 p-0.5"
            />
            <div className="flex-1">
              <div className="flex justify-between text-xs text-zinc-400 mb-1">
                <label htmlFor={`${idPrefix}-bg-opacity`}>Box Opacity</label>
                <span className="font-mono tabular-nums">
                  {Math.round(value.bgOpacity * 100)}%
                </span>
              </div>
              <input
                id={`${idPrefix}-bg-opacity`}
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={value.bgOpacity}
                onChange={(e) =>
                  onChange({ bgOpacity: Number.parseFloat(e.target.value) })
                }
                className="w-full accent-amber-500"
              />
            </div>
          </div>
        ) : (
          <div className="sm:col-span-7 text-xs text-zinc-500 pb-2">
            {value.bgStyle === 'shadow'
              ? 'Crisp stroke with a soft drop shadow.'
              : 'Stroke only — no background box or shadow.'}
          </div>
        )}
      </div>

      {/* Top / Bottom Background Positioning */}
      <div className="border-t border-zinc-800/80 pt-4 grid grid-cols-1 gap-4 sm:grid-cols-12 items-start">
        <div className="sm:col-span-5">
          <span className="block text-xs font-medium text-zinc-300 mb-1.5">
            Position (Alignment={value.alignment})
          </span>
          <div
            data-testid={`${idPrefix}-alignment-grid`}
            className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950 p-2"
          >
            <div>
              <span className="block text-[10px] font-mono text-zinc-500 mb-1">
                Top BG (above video)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {CAPTION_ALIGNMENT_GRID.filter((c) => c.band === 'top').map((cell) => {
                  const active = value.alignment === cell.alignment;
                  return (
                    <button
                      key={cell.alignment}
                      type="button"
                      aria-label={`${idPrefix === 'hook' ? 'Caption' : 'Subtitle'} ${cell.ariaLabel}`}
                      aria-pressed={active}
                      onClick={() => onChange({ alignment: cell.alignment })}
                      className={`rounded py-1.5 text-xs font-mono transition-colors ${
                        active
                          ? 'bg-amber-500 text-zinc-950 font-semibold'
                          : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {cell.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-center rounded border border-dashed border-zinc-800 bg-zinc-900/40 py-1 text-[10px] font-mono text-zinc-500">
              16:9 Video Content (No Captions)
            </div>
            <div>
              <span className="block text-[10px] font-mono text-zinc-500 mb-1">
                Bottom BG (below video)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {CAPTION_ALIGNMENT_GRID.filter((c) => c.band === 'bottom').map((cell) => {
                  const active = value.alignment === cell.alignment;
                  return (
                    <button
                      key={cell.alignment}
                      type="button"
                      aria-label={`${idPrefix === 'hook' ? 'Caption' : 'Subtitle'} ${cell.ariaLabel}`}
                      aria-pressed={active}
                      onClick={() => onChange({ alignment: cell.alignment })}
                      className={`rounded py-1.5 text-xs font-mono transition-colors ${
                        active
                          ? 'bg-amber-500 text-zinc-950 font-semibold'
                          : 'bg-zinc-900 text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {cell.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="sm:col-span-7 space-y-3">
          <div>
            <span className="block text-xs font-medium text-zinc-300 mb-1.5">
              Background Band Presets
            </span>
            <div className="flex flex-wrap gap-1.5">
              {TEXT_POSITION_PRESETS.map((preset) => {
                const active =
                  value.alignment === preset.alignment &&
                  Math.abs(value.marginV - preset.marginV) <= 20;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        alignment: preset.alignment,
                        marginV: preset.marginV,
                        marginX: preset.marginX,
                      })
                    }
                    className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-zinc-300 mb-1">
              <label htmlFor={`${idPrefix}-margin-v`}>
                {value.alignment >= 7 ? 'Top BG Edge Margin' : 'Bottom BG Edge Margin'}
              </label>
              <span className="font-mono text-zinc-400 tabular-nums">
                {value.marginV}px / {maxMargin}px max
              </span>
            </div>
            <input
              id={`${idPrefix}-margin-v`}
              type="range"
              min={24}
              max={maxMargin}
              step={10}
              value={value.marginV}
              onChange={(e) =>
                onChange({ marginV: Number.parseInt(e.target.value, 10) })
              }
              className="w-full accent-amber-500"
            />
            <p className="mt-1 text-[11px] text-zinc-500">
              Locked inside the top or bottom background band.
            </p>
          </div>

          <div>
            <div className="flex justify-between text-xs text-zinc-300 mb-1">
              <label htmlFor={`${idPrefix}-margin-x`}>Horizontal Safe Inset (L/R)</label>
              <span className="font-mono text-zinc-400 tabular-nums">
                {value.marginX}px
              </span>
            </div>
            <input
              id={`${idPrefix}-margin-x`}
              type="range"
              min={16}
              max={260}
              step={8}
              value={value.marginX}
              onChange={(e) =>
                onChange({ marginX: Number.parseInt(e.target.value, 10) })
              }
              className="w-full accent-amber-500"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
