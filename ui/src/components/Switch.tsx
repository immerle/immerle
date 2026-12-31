import { Platform, Switch as NativeSwitch, SwitchProps } from 'react-native';
import { useColors } from '../theme/colors';

/** On/off switch in the app's colors. On web, the thumb would otherwise turn teal when on. */
export function Switch(props: Omit<SwitchProps, 'trackColor' | 'thumbColor'>) {
  const colors = useColors();
  const thumb = Platform.OS === 'web' ? { thumbColor: '#ffffff', activeThumbColor: '#ffffff' } : null;
  return <NativeSwitch trackColor={{ true: colors.primary, false: colors.border }} {...thumb} {...props} />;
}
