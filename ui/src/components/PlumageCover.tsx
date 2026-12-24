import { View } from 'react-native';
import { Ionicon } from './Ionicon';
import { areaColor, INK } from '../theme/plumage';

const ICON = { liked: 'heart', hallOfFame: 'trophy', local: 'cloud-upload', radio: 'radio' } as const;

/**
 * Cover of a built-in collection: its feather, with a wing cut out of it the
 * way the logo is, by a gap showing what is behind.
 */
export function PlumageCover({ area, size, rounded = 12 }: { area: keyof typeof ICON; size: number; rounded?: number }) {
  const wing = size * 1.5;
  return (
    <View className="items-center justify-center overflow-hidden" style={{ width: size, height: size, borderRadius: rounded, backgroundColor: areaColor[area] }}>
      <View
        className="absolute border-background"
        style={{ backgroundColor: INK + '24', width: wing, height: wing, left: -wing * 0.42, top: size * 0.62, borderWidth: Math.max(2, size * 0.035), borderRadius: wing / 2 }}
      />
      <Ionicon name={ICON[area]} size={Math.round(size * 0.42)} color={INK} />
    </View>
  );
}
