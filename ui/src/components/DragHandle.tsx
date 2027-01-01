import { Platform, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicon } from './Ionicon';
import { useColors } from '../theme/colors';

/**
 * Grip icon that arms a DraggableFlatList row for reordering. Built on the
 * Gesture API rather than a Touchable*: TouchableOpacity's internal press
 * state machine can get stuck in BEGAN when the list's outer pan gesture
 * takes over mid-press, silently no-oping the next tap. Gesture.Tap() has no
 * such carried-over state.
 *
 * Uses `onBegin` (fires on touch-down) not `onStart` (fires only once the
 * tap is recognized, near release) — the drag needs to arm immediately to
 * track the same touch's movement.
 */
export function DragHandle({
  drag,
  disabled,
  onMove,
  accessibilityLabel,
}: {
  drag: () => void;
  disabled?: boolean;
  /** Moves the row one place without dragging: arrow keys on web, adjust gestures with a screen reader. */
  onMove?: (delta: 1 | -1) => void;
  accessibilityLabel: string;
}) {
  const colors = useColors();
  const gesture = Gesture.Tap()
    .enabled(!disabled)
    .onBegin(drag)
    .runOnJS(true);

  return (
    <GestureDetector gesture={gesture}>
      <View hitSlop={8} accessibilityLabel={accessibilityLabel} className="web:cursor-grab" {...moveProps(onMove)}>
        <Ionicon name="reorder-three" size={24} color={colors.muted} />
      </View>
    </GestureDetector>
  );
}

/** Steps by one without dragging: adjust gestures for screen readers, arrow keys on the web. */
export function moveProps(onMove?: (delta: 1 | -1) => void) {
  if (!onMove) return null;
  if (Platform.OS !== 'web') {
    return {
      accessible: true,
      accessibilityRole: 'adjustable' as const,
      accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
      onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => onMove(e.nativeEvent.actionName === 'increment' ? 1 : -1),
    };
  }
  return {
    role: 'button' as const,
    tabIndex: 0 as const,
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      onMove(e.key === 'ArrowDown' ? 1 : -1);
    },
  };
}
