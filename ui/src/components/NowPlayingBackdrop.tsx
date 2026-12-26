import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useColorScheme } from 'nativewind';
import { useColors } from '../theme/colors';

/**
 * Background of the full-screen player: the artwork, blurred across the whole
 * screen, cross-fading when the track changes. A veil in the page color keeps
 * the text readable whatever the picture, in both themes.
 */
export function NowPlayingBackdrop({ url }: { url?: string }) {
  const colors = useColors();
  const dark = useColorScheme().colorScheme === 'dark';
  return (
    <View pointerEvents="none" className="overflow-hidden bg-background" style={StyleSheet.absoluteFill}>
      {url ? (
        // Larger than the screen: a blur fades out along its own edges.
        <Image source={{ uri: url }} style={{ position: 'absolute', top: -80, right: -80, bottom: -80, left: -80 }} contentFit="cover" blurRadius={60} transition={600} accessibilityLabel="" />
      ) : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: dark ? 0.7 : 0.84 }]} />
    </View>
  );
}
