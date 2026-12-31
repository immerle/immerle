import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, SharedValue, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { usePlayer } from '../audio/store';

const SIZE = 14;
/** Where each bar sits in the cycle, and its height when paused. */
const PHASES = [0.1, 0.55, 0.3];

/** Marks the track in the player: bars that dance while it plays, and stand still on pause. */
export function PlayingBars({ color }: { color: string }) {
  const playing = usePlayer((s) => s.status === 'playing');
  const clock = useSharedValue(0);

  useEffect(() => {
    if (playing) clock.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1);
    else {
      cancelAnimation(clock);
      clock.value = 0;
    }
    return () => cancelAnimation(clock);
  }, [playing, clock]);

  return (
    <View aria-hidden className="flex-row items-end justify-between" style={{ width: SIZE, height: SIZE }}>
      {PHASES.map((phase) => (
        <Bar key={phase} clock={clock} phase={phase} color={color} />
      ))}
    </View>
  );
}

function Bar({ clock, phase, color }: { clock: SharedValue<number>; phase: number; color: string }) {
  const style = useAnimatedStyle(() => ({
    height: SIZE * (0.3 + 0.7 * Math.abs(Math.sin(Math.PI * (clock.value + phase)))),
  }));
  return <Animated.View style={[{ width: 3, borderRadius: 1, backgroundColor: color }, style]} />;
}
