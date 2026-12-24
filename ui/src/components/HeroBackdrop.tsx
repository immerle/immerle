import { ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useColorScheme } from 'nativewind';
import { useColors } from '../theme/colors';

const LIGHT_THEME_PANEL = '#3a3a3a';

/**
 * Immersive header backdrop, Spotify-style: the artwork blown up and blurred
 * behind the content, darkened, and faded into the page background at the
 * bottom. Falls back to a flat tinted panel when there's no artwork.
 * Always dark, whatever the theme: its content is white.
 */
export function HeroBackdrop({
  url,
  tint,
  height,
  children,
}: {
  url?: string;
  /** Colored gradient glow used instead of the flat gray panel when there's no
   * artwork (e.g. radio: stations rarely have cover art). */
  tint?: string;
  height: number;
  children: ReactNode;
}) {
  const colors = useColors();
  const dark = useColorScheme().colorScheme === 'dark';
  return (
    <View style={{ height }} className="overflow-hidden">
      {url ? (
        <>
          <Image
            source={{ uri: url }}
            style={StyleSheet.absoluteFill}
            blurRadius={60}
            resizeMode="cover"
          />
          {/* Darken the photo for legibility. */}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.45)' }]} />
        </>
      ) : tint ? (
        <LinearGradient
          colors={[tint + '66', tint + '1f', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={[StyleSheet.absoluteFill, dark ? null : { backgroundColor: LIGHT_THEME_PANEL }]}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? colors.surfaceAlt : LIGHT_THEME_PANEL }]} />
      )}
      {/* Fade to the page background. The text on top is always white, so the
          light theme darkens the bottom instead and ends on a clean edge. */}
      <LinearGradient
        colors={['transparent', dark ? colors.background : 'rgba(0,0,0,0.6)']}
        locations={[0.35, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>{children}</View>
    </View>
  );
}
