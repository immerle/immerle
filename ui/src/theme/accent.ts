/**
 * User-customizable accent color.
 *
 * Only `primary`/`accent` follow the user's choice — the neutral palette and the
 * semantic colors (success/danger) stay fixed so meaning is preserved. The text
 * color shown *on* the accent (buttons, the play FAB) is computed for contrast.
 */

import { plumage } from './plumage';

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

/** Default accent, the bird's breast, then the preset palette: its other feathers first. */
export const DEFAULT_ACCENT = plumage.yellow;

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'yellow', label: 'Jaune', hex: DEFAULT_ACCENT },
  { id: 'red', label: 'Rouge', hex: plumage.red },
  { id: 'pink', label: 'Rose', hex: plumage.pink },
  { id: 'blue', label: 'Bleu', hex: plumage.blue },
  { id: 'green', label: 'Vert', hex: plumage.green },
  { id: 'emerald', label: 'Émeraude', hex: '#10b981' },
  { id: 'teal', label: 'Sarcelle', hex: '#14b8a6' },
  { id: 'cyan', label: 'Cyan', hex: '#06b6d4' },
  { id: 'indigo', label: 'Indigo', hex: '#6366f1' },
  { id: 'violet', label: 'Violet', hex: '#8b5cf6' },
  { id: 'fuchsia', label: 'Fuchsia', hex: '#d946ef' },
  { id: 'orange', label: 'Orange', hex: '#f97316' },
];

/** Accepts `#rgb`, `#rrggbb`, or the same without the leading `#`. */
export function normalizeHex(input: string): string | null {
  let h = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(h)) {
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return `#${h.toLowerCase()}`;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace(/^#/, '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** "R G B" channel string consumed by the CSS variables / NativeWind `vars()`. */
export function hexToChannels(hex: string): string {
  return rgb(hex).join(' ');
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

/** Minimum contrast for normal text (WCAG AA). */
const READABLE = 4.5;
/** Margin for accent text on its own pale tint (badges, selected options). */
const READABLE_ON_TINT = 5.4;

/** Pick black or white text for legibility on the given background color. */
export function contrastForeground(hex: string): '#000000' | '#ffffff' {
  return contrastRatio(hex, '#ffffff') >= READABLE ? '#ffffff' : '#000000';
}

/**
 * The accent as displayed on `background`, the darkest light surface: accents
 * are picked for a dark interface, so on a light one the same hue is darkened
 * until it can be read as text.
 */
export function readableAccent(hex: string, background: string): string {
  const channels = rgb(hex);
  for (let k = 1; k > 0; k -= 0.02) {
    const shade = `#${channels.map((c) => Math.round(c * k).toString(16).padStart(2, '0')).join('')}`;
    if (contrastRatio(shade, background) >= READABLE_ON_TINT) return shade;
  }
  return '#000000';
}
