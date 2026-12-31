import { Platform } from 'react-native';

/** Value of a slider after a key press, or null when the key is not for it. */
export function sliderValueForKey(key: string, value: number, max: number, step: number): number | null {
  const clamp = (v: number) => Math.max(0, Math.min(max, v));
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(value - step);
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(value + step);
    case 'Home':
      return 0;
    case 'End':
      return max;
    default:
      return null;
  }
}

/**
 * Web props making a pointer-only slider focusable, named and usable with the
 * arrow keys. Native platforms already do this.
 */
export function sliderKeyboardProps({ label, value, max, step, valueText, onChange, disabled }: {
  label: string;
  value: number;
  max: number;
  step: number;
  valueText: string;
  onChange: (value: number) => void;
  disabled?: boolean;
}): object {
  if (Platform.OS !== 'web') return { accessibilityLabel: label };
  return {
    tabIndex: disabled ? -1 : 0,
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': Math.round(max),
    'aria-valuenow': Math.round(value),
    'aria-valuetext': valueText,
    'aria-disabled': disabled,
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      const next = disabled ? null : sliderValueForKey(e.key, value, max, step);
      if (next === null) return;
      e.preventDefault();
      onChange(next);
    },
  };
}
