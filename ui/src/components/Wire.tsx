import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { FEET, SongBird } from './SongBird';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { formatDuration } from '../utils/format';
import { sliderKeyboardProps } from '../utils/sliderKeys';

/** Half the slider's own thumb: its travel stops that far from each end. */
const INSET = 10;
const TOUCH = 20;

/**
 * Playback progress as a wire, with the bird perched where the song is. Drag it
 * to seek. The component is as thin as the wire: the bird and the touch area
 * spill over whatever is above and below.
 */
export function Wire({
  position,
  duration,
  playing,
  birdHeight,
  live = false,
  disabled = false,
  onScrub,
  onSeek,
}: {
  position: number;
  duration: number;
  playing: boolean;
  birdHeight: number;
  /** Radio: no beginning nor end, the bird sits in the middle. */
  live?: boolean;
  disabled?: boolean;
  /** Without these two, the wire only shows progress. */
  onScrub?: (seconds: number | null) => void;
  onSeek?: (seconds: number) => void;
}) {
  const t = useT();
  const colors = useColors();
  const [width, setWidth] = useState(0);
  const progress = live ? 0.5 : duration > 0 ? Math.min(position / duration, 1) : 0;
  const x = INSET + progress * Math.max(0, width - 2 * INSET);
  const birdWidth = birdHeight * 1.23;
  const left = Math.max(2, Math.min(x - birdWidth * FEET, width - birdWidth - 2));
  const max = duration > 0 ? duration : 1;

  return (
    <View style={{ height: 2, zIndex: 1, backgroundColor: colors.border }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {live ? null : <View style={{ height: 2, width: x, backgroundColor: colors.primary }} />}
      {width > 0 ? (
        <View pointerEvents="none" style={{ position: 'absolute', left, bottom: 1 }}>
          <SongBird singing={playing} height={birdHeight} />
        </View>
      ) : null}
      {onSeek && !live ? (
        <Slider
          style={[StyleSheet.absoluteFill, { top: -TOUCH / 2, bottom: undefined, height: TOUCH }]}
          {...sliderKeyboardProps({
            label: t('components.player.seek'),
            value: position,
            max,
            step: 5,
            valueText: t('components.player.seekValue', { position: formatDuration(position), duration: formatDuration(duration) }),
            onChange: onSeek,
            disabled,
          })}
          disabled={disabled}
          minimumValue={0}
          maximumValue={max}
          value={position}
          minimumTrackTintColor="transparent"
          maximumTrackTintColor="transparent"
          thumbTintColor="transparent"
          onValueChange={(v) => onScrub?.(v)}
          onSlidingComplete={(v) => {
            onScrub?.(null);
            onSeek(v);
          }}
        />
      ) : null}
    </View>
  );
}
