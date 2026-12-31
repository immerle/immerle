import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useColorScheme } from 'nativewind';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

/**
 * The website's backdrop: the logo's colors as slow, drifting glows. Kept for
 * the screens before sign-in, where there is no cover to bring color yet.
 */
export function Aurora() {
  const dark = useColorScheme().colorScheme === 'dark';
  const drift = useSharedValue(0);
  useEffect(() => {
    drift.value = withRepeat(withTiming(1, { duration: 22000, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [drift]);
  // Larger than the screen, so that turning it never uncovers a corner.
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1.25 + drift.value * 0.15 }, { rotate: `${drift.value * 8 - 4}deg` }] }));

  return (
    <View pointerEvents="none" aria-hidden className="overflow-hidden" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: dark ? 0.75 : 0.45 }, style]}>
        <Image source={require('../../assets/aurora.webp')} style={StyleSheet.absoluteFill} contentFit="fill" accessibilityLabel="" />
      </Animated.View>
    </View>
  );
}
