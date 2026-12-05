import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dark, light } from '../frontend/src/design/tokens.ts';

function luminance(color) {
  assert.match(color, /^#[0-9a-f]{6}$/i);
  const [red, green, blue] = color.slice(1).match(/../g).map((channel) => {
    const srgb = Number.parseInt(channel, 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function checkContrast(colors, foreground, background, threshold) {
  const first = luminance(colors[foreground]);
  const second = luminance(colors[background]);
  const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  assert.ok(ratio >= threshold, `${foreground} on ${background} is ${ratio.toFixed(2)}:1, expected at least ${threshold}:1`);
}

const surfaces = ['background', 'surface', 'surfaceSubtle', 'surfaceElevated'];
for (const [name, colors] of Object.entries({ light, dark })) {
  test(`${name} theme meets 4.5:1 text and 3:1 control contrast`, () => {
    for (const surface of surfaces) {
      for (const text of ['textPrimary', 'textSecondary', 'textMuted']) checkContrast(colors, text, surface, 4.5);
      for (const control of ['borderStrong', 'actionPrimary', 'focus']) checkContrast(colors, control, surface, 3);
    }
    for (const [foreground, background] of [
      ['actionForeground', 'actionPrimary'], ['textPrimary', 'selection'], ['textSecondary', 'mapLand'],
      ['successForeground', 'successSurface'], ['warningForeground', 'warningSurface'], ['dangerForeground', 'dangerSurface'],
    ]) checkContrast(colors, foreground, background, 4.5);
    for (const mapSurface of ['mapLand', 'mapBackground']) {
      checkContrast(colors, 'actionPrimary', mapSurface, 3);
      checkContrast(colors, 'mapBorder', mapSurface, 3);
    }
  });
}

test('web accent, keyboard focus and selection match light and dark theme tokens', () => {
  const css = readFileSync(new URL('../frontend/src/design/global.css', import.meta.url), 'utf8');
  const roots = [...css.matchAll(/:root\s*\{([^}]+)\}/g)];
  assert.equal(roots.length, 2);
  for (const [index, colors] of [light, dark].entries()) {
    for (const [property, token] of Object.entries({
      'accent-color': 'actionPrimary', '--focus-outer': 'focus', '--selection': 'selection', '--selection-text': 'textPrimary',
      '--focus-inner': 'surface',
    })) {
      assert.match(roots[index][1], new RegExp(`^\\s*${property}\\s*:\\s*${colors[token]}\\s*;`, 'm'));
    }
  }
});

test('profile and map previews preserve source colors', () => {
  for (const path of ['components/photos.tsx', 'features/maps/KakaoBase.web.tsx', 'features/experiences/MemoryPhotos.tsx']) {
    const source = readFileSync(new URL(`../frontend/src/${path}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /grayscale\s*\(|saturate\s*\(\s*0(?:%|\s*\))|FeColorMatrix/, path);
  }
});
