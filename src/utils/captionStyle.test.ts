import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_ALIGNMENT_GRID,
  CAPTION_STYLE_PRESETS,
  STUDIO_FONT_CATALOG,
  TEXT_POSITION_PRESETS,
  applyTextCase,
  clampAlignmentToBg,
  getHorizontalAlignFromAss,
  getMaxBgCaptionMargin,
  getVerticalZoneFromAss,
  hexToAssColor,
  resolveCaptionStyle,
  resolveHookStyle,
  resolveSubtitleStyle,
} from './captionStyle';

test('STUDIO_FONT_CATALOG includes wide range of creator fonts across all categories', () => {
  assert.ok(STUDIO_FONT_CATALOG.length >= 20);
  const categories = new Set(STUDIO_FONT_CATALOG.map((f) => f.category));
  assert.deepEqual(
    categories,
    new Set(['Impact & Display', 'Modern Sans', 'Editorial Serif', 'Monospace'])
  );
  assert.ok(CAPTION_STYLE_PRESETS.length >= 4);
  assert.ok(CAPTION_STYLE_PRESETS.every((p) => typeof p.style.font === 'string'));
});

test('resolveCaptionStyle locks captions strictly inside top or bottom background bands', () => {
  const defaults = resolveCaptionStyle({ font: 'Oswald' });
  assert.equal(defaults.font, 'Oswald');
  assert.equal(defaults.fontWeight, 'bold');
  assert.equal(defaults.captionAlignment, 8);
  assert.equal(defaults.textColor, '#FFFFFF');
  assert.equal(defaults.captionMarginX, 48);
  assert.equal(defaults.hookPosition, 'top');

  // Legacy middle alignments (4, 5, 6) snap to top background band (7, 8, 9)
  assert.equal(clampAlignmentToBg(4), 7);
  assert.equal(clampAlignmentToBg(5), 8);
  assert.equal(clampAlignmentToBg(6), 9);

  // Grid & presets never expose middle row over 16:9 content
  assert.ok(CAPTION_ALIGNMENT_GRID.every((c) => c.alignment <= 3 || c.alignment >= 7));
  assert.ok(TEXT_POSITION_PRESETS.every((p) => p.alignment <= 3 || p.alignment >= 7));

  const clamped = resolveCaptionStyle({
    fontSize: 999,
    outlineWidth: 42,
    captionMarginTop: 5,
    captionAlignment: 5,
    hookPosition: 'center',
    captionBgOpacity: 4,
    textColor: 'invalid-hex',
  });
  assert.equal(clamped.fontSize, 120);
  assert.equal(clamped.outlineWidth, 8);
  assert.equal(clamped.captionMarginTop, 24);
  assert.equal(clamped.captionAlignment, 8);
  assert.equal(clamped.hookPosition, 'top');
  assert.equal(clamped.captionBgOpacity, 1);
  assert.equal(clamped.textColor, '#FFFFFF');

  const highMargin = resolveCaptionStyle({ fontSize: 64, captionMarginTop: 900 });
  assert.equal(highMargin.captionMarginTop, getMaxBgCaptionMargin(64));
  assert.ok(highMargin.captionMarginTop <= 460);
});

test('resolveHookStyle and resolveSubtitleStyle stay independent and BG-band clamped', () => {
  const config = {
    font: 'JetBrains Mono',
    fontSize: 52,
    textColor: '#34D399',
    captionAlignment: 2 as const,
    captionMarginTop: 180,
    hookStyle: {
      font: 'Anton',
      fontSize: 78,
      textColor: '#FACC15',
      textCase: 'uppercase' as const,
      bgStyle: 'shadow' as const,
      alignment: 5 as const, // legacy middle must clamp to Top BG (8)
      marginV: 900,
    },
  };

  const sub = resolveSubtitleStyle(config);
  const hook = resolveHookStyle(config);

  assert.equal(sub.font, 'JetBrains Mono');
  assert.equal(sub.textColor, '#34D399');
  assert.equal(sub.alignment, 2);
  assert.equal(sub.marginV, 180);

  assert.equal(hook.font, 'Anton');
  assert.equal(hook.textColor, '#FACC15');
  assert.equal(hook.textCase, 'uppercase');
  assert.equal(hook.bgStyle, 'shadow');
  assert.equal(hook.alignment, 8); // clamped out of video center
  assert.equal(hook.marginV, getMaxBgCaptionMargin(78));
});

test('hexToAssColor formats ASS BBGGRR color with inverted alpha byte', () => {
  // Opaque bright gold #FACC15 -> alpha 00, B=15, G=CC, R=FA
  assert.equal(hexToAssColor('#FACC15', 1), '&H0015CCFA');
  // 0% opacity black -> alpha FF
  assert.equal(hexToAssColor('#000000', 0), '&HFF000000');
  // ~50% opacity red #FF0000 -> alpha 80 (128)
  assert.equal(hexToAssColor('#FF0000', 0.5), '&H800000FF');
});

test('ASS alignment helpers map alignments and text case converts properly', () => {
  assert.equal(getHorizontalAlignFromAss(7), 'left');
  assert.equal(getHorizontalAlignFromAss(5), 'center');
  assert.equal(getHorizontalAlignFromAss(3), 'right');

  assert.equal(getVerticalZoneFromAss(9), 'top');
  assert.equal(getVerticalZoneFromAss(4), 'middle');
  assert.equal(getVerticalZoneFromAss(2), 'bottom');

  assert.equal(applyTextCase('Raising $10M', 'uppercase'), 'RAISING $10M');
  assert.equal(applyTextCase('Raising $10M', 'lowercase'), 'raising $10m');
  assert.equal(applyTextCase('Raising $10M', 'normal'), 'Raising $10M');
});
