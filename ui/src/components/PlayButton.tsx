import { Pressable } from 'react-native';
import { Ionicon } from './Ionicon';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';

/**
 * The round play/pause button, in the accent color, with a soft shadow and a press scale. Reused on album/playlist heroes
 * and anywhere a primary "play" affordance is needed.
 */
export function PlayButton({
  playing,
  onPress,
  size = 56,
  accessibilityLabel,
  disabled,
  tabIndex,
}: {
  playing?: boolean;
  onPress?: () => void;
  size?: number;
  accessibilityLabel?: string;
  disabled?: boolean;
  /** Web: -1 leaves it out of the keyboard's path. */
  tabIndex?: 0 | -1;
}) {
  const t = useT();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      tabIndex={tabIndex}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={accessibilityLabel ?? t(playing ? 'components.player.pause' : 'components.player.play')}
      className={`items-center justify-center rounded-full bg-primary active:scale-95 ${disabled ? 'opacity-40' : 'web:hover:scale-105'}`}
      style={{
        width: size,
        height: size,
        shadowColor: '#000',
        shadowOpacity: 0.3,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }}
    >
      <Ionicon
        name={playing ? 'pause' : 'play'}
        size={Math.round(size * 0.46)}
        color={colors.primaryForeground}
      />
    </Pressable>
  );
}
