import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_STYLE_PRESETS,
  STUDIO_FONT_CATALOG,
  applyTextCase,
  getHorizontalAlignFromAss,
  getVerticalZoneFromAss,
  hexToAssColor,
  resolveCaptionStyle,
} from './captionStyle';

test('STUDIO_FONT_CATALOG includes wide range of creator fonts across all categories', () => {
  assert.ok(STUDIO_FONT_CATALOG.length >= 20);
  const categories = new Set(STUDIO_FONT_CATALOG.map((f) => f.category));
  assert.deepEqual(
    categories,
    new Set(['Impact & Display', 'Modern Sans', 'Editorial Serif', 'Monospace'])
  );
  assert.ok(CAPTION_STYLE_PRESETS.length >= 4);
});

test('resolveCaptionStyle supplies safe defaults and clamps bounds', () => {
  const defaults = resolveCaptionStyle({ font: 'Oswald' });
  assert.equal(defaults.font, 'Oswald');
  assert.equal(defaults.fontWeight, 'bold');
  assert.equal(defaults.captionAlignment, 8);
  assert.equal(defaults.textColor, '#FFFFFF');
  assert.equal(defaults.captionMarginX, 48);
  assert.equal(defaults.hookPosition, 'center');

  const clamped = resolveCaptionStyle({
    fontSize: 999,
    outlineWidth: 42,
    captionMarginTop: 5,
    captionBgOpacity: 4,
    textColor: 'invalid-hex',
  });
  assert.equal(clamped.fontSize, 120);
  assert.equal(clamped.outlineWidth, 8);
  assert.equal(clamped.captionMarginTop, 20);
  assert.equal(clamped.captionBgOpacity, 1);
  assert.equal(clamped.textColor, '#FFFFFF');
});

test('hexToAssColor formats ASS BBGGRR color with inverted alpha byte', () => {
  // Opaque bright gold #FACC15 -> alpha 00, B=15, G=CC, R=FA
  assert.equal(hexToAssColor('#FACC15', 1), '&H0015CCFA');
  // 0% opacity black -> alpha FF
  assert.equal(hexToAssColor('#000000', 0), '&HFF000000');
  // ~50% opacity red #FF0000 -> alpha 80 (128)
  assert.equal(hexToAssColor('#FF0000', 0.5), '&H800000FF');
});

test('ASS alignment helpers map all 9 positions and text case converts properly', () => {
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
