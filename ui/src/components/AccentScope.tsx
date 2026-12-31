import { ReactNode, useLayoutEffect } from 'react';
import { Platform, View } from 'react-native';
import { vars } from 'nativewind';
import { useTheme } from '../theme/store';
import { useColors } from '../theme/colors';
import { hexToChannels } from '../theme/accent';

/**
 * Applies the user's custom accent, in its shade for the current theme, to the
 * NativeWind CSS variables (so `bg-primary`, `text-primary`, focus rings, etc.
 * follow it). Web sets them on the document root, which also covers
 * portals/modals; native wraps the subtree.
 */
export function AccentScope({ children }: { children: ReactNode }) {
  const custom = useTheme((s) => s.accent !== null);
  const { primary, primaryForeground } = useColors();

  // Layout effect: applied before the first paint, so the default never flashes.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !custom) return;
    const { style } = document.documentElement;
    const values = accentVars(primary, primaryForeground);
    for (const [name, value] of Object.entries(values)) style.setProperty(name, value);
    return () => {
      for (const name of Object.keys(values)) style.removeProperty(name);
    };
  }, [custom, primary, primaryForeground]);

  return <View style={[{ flex: 1 }, custom ? vars(accentVars(primary, primaryForeground)) : undefined]}>{children}</View>;
}

function accentVars(primary: string, foreground: string) {
  return {
    '--color-primary': hexToChannels(primary),
    '--color-accent': hexToChannels(primary),
    '--color-primary-foreground': hexToChannels(foreground),
  };
}
