import { ACCENT_PRESETS, contrastForeground, contrastRatio, readableAccent } from './accent';

// surfaceAlt of the light theme, the darkest surface accents are read on.
const LIGHT_SURFACE = '#ededed';

test('every accent stays readable in light theme, as text and as a button', () => {
  for (const { id, hex } of [...ACCENT_PRESETS, { id: 'white', hex: '#ffffff' }]) {
    const shade = readableAccent(hex, LIGHT_SURFACE);
    expect([id, contrastRatio(shade, LIGHT_SURFACE) >= 4.5]).toEqual([id, true]);
    expect([id, contrastRatio(shade, contrastForeground(shade)) >= 4.5]).toEqual([id, true]);
  }
});

test('an accent that is already readable is left alone', () => {
  expect(readableAccent('#1d4ed8', LIGHT_SURFACE)).toBe('#1d4ed8');
});
