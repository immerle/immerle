import { useColorScheme } from 'nativewind';
import { contrastForeground, readableAccent } from './accent';
import { useTheme } from './store';

/**
 * Raw color values mirroring the CSS variables in `global.css`. Used where a
 * Tailwind class can't reach — native props like `tabBarActiveTintColor`,
 * `ActivityIndicator` color, status bar, gradients.
 */
export const palette = {
  light: {
    background: '#ffffff',
    surface: '#f4f6f9',
    surfaceAlt: '#e8ecf2',
    foreground: '#0a0a0c',
    muted: '#5a6170',
    border: '#dce1e9',
    // Yellow cannot be read on white: daylight uses the wing's blue.
    primary: '#0a55b5',
    primaryForeground: '#ffffff',
    accent: '#0a55b5',
    danger: '#c81e1e',
    success: '#0f6b30',
  },
  dark: {
    background: '#0a0a0c',
    surface: '#141417',
    surfaceAlt: '#232328',
    foreground: '#ffffff',
    muted: '#b2b2ba',
    border: '#2a2a30',
    primary: '#fcac01',
    primaryForeground: '#0a0a0c',
    accent: '#fcac01',
    danger: '#e5303a',
    success: '#2fc75a',
  },
} as const;

export type ColorTokens = { [K in keyof typeof palette.light]: string };

/** Current resolved color tokens, reactive to the color scheme and custom accent. */
export function useColors(): ColorTokens {
  const { colorScheme } = useColorScheme();
  const chosen = useTheme((s) => s.accent);
  const base = colorScheme === 'dark' ? palette.dark : palette.light;
  if (!chosen) return base;
  const accent = colorScheme === 'dark' ? chosen : readableAccent(chosen, base.surfaceAlt);
  // Only the accent follows the user's choice; neutrals/semantics stay fixed.
  return { ...base, primary: accent, accent, primaryForeground: contrastForeground(accent) };
}
