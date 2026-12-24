import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

/** Width over height of the logo. */
const RATIO = 855.1 / 695.65;
/** Where its feet are, from the left. */
export const FEET = 0.575;

const NOTE = { duration: 110, easing: Easing.out(Easing.quad) };

/**
 * The bird of the logo, come alive: it lifts its head and sings while music
 * plays, three notes at a time, and stays quiet otherwise. Reanimated leaves it
 * still for people who ask their system for reduced motion.
 */
export function SongBird({ singing, height }: { singing: boolean; height: number }) {
  // 0: beak closed, looking ahead. 1: head up, beak open.
  const note = useSharedValue(0);

  useEffect(() => {
    if (!singing) {
      note.value = withTiming(0, NOTE);
      return;
    }
    const chirp = (high: number) => [withTiming(high, NOTE), withTiming(0.25, NOTE)];
    note.value = withRepeat(
      withSequence(...chirp(0.8), ...chirp(1), withTiming(1, NOTE), withTiming(1, { duration: 260 }), withTiming(0, { duration: 220 }), withDelay(1300, withTiming(0, NOTE))),
      -1,
    );
  }, [singing, note]);

  const head = useAnimatedStyle(() => ({ transform: [{ rotate: `${note.value * -14}deg` }] }));
  const top = useAnimatedStyle(() => ({ transform: [{ rotate: `${note.value * -16}deg` }] }));
  const bottom = useAnimatedStyle(() => ({ transform: [{ rotate: `${note.value * 20}deg` }] }));

  return (
    <View style={{ width: height * RATIO, height }} pointerEvents="none" aria-hidden>
      <Animated.Image source={require('../../assets/bird/body.png')} style={styles.layer} resizeMode="contain" />
      <Animated.View style={[styles.layer, styles.neck, head]}>
        <Animated.Image source={require('../../assets/bird/beak-top.png')} style={[styles.layer, styles.beak, top]} resizeMode="contain" />
        <Animated.Image source={require('../../assets/bird/beak-bottom.png')} style={[styles.layer, styles.beak, bottom]} resizeMode="contain" />
        <Animated.Image source={require('../../assets/bird/head.png')} style={styles.layer} resizeMode="contain" />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  neck: { transformOrigin: '75% 26%' },
  beak: { transformOrigin: '89% 12%' },
});
