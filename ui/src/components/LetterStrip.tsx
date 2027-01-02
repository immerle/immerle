import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useT } from '../i18n/store';
import { letterAt, LetterIndex } from '../utils/letterIndex';
import { moveProps } from './DragHandle';

/** The list's right gutter, which the strip sits in. */
export const STRIP_WIDTH = 16;
/** Below this height per letter, only every 2nd or 3rd letter is drawn; all stay reachable. */
const MIN_LETTER_HEIGHT = 13;
const BUBBLE = 56;

/**
 * The A–Z strip over a long list's right edge, on phones: tap or slide a
 * finger along it to jump to a letter. A bubble beside the finger shows the
 * letter it hides. Screen readers adjust it, keyboards use the arrow keys.
 */
export function LetterStrip({ index, onJump }: { index: LetterIndex; onJump: (row: number) => void }) {
  const t = useT();
  const [height, setHeight] = useState(0);
  const [current, setCurrent] = useState(-1);
  const [fingerY, setFingerY] = useState<number | null>(null);
  // The strip's top on the page, taken when a touch starts: pageY stays right
  // when the finger leaves the strip, locationY does not on native.
  const top = useRef(0);
  const count = index.letters.length;
  const step = height ? Math.ceil((count * MIN_LETTER_HEIGHT) / height) : 1;

  const jump = (letter: number) => {
    setCurrent(letter);
    onJump(index.rows[letter]);
  };
  const follow = (pageY: number, force: boolean) => {
    const y = pageY - top.current;
    const letter = letterAt(y, height, count);
    setFingerY(y);
    if (force || letter !== current) jump(letter);
  };

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {fingerY != null && current >= 0 ? (
        <View
          pointerEvents="none"
          className="items-center justify-center rounded-2xl bg-surface-alt"
          style={{ position: 'absolute', right: STRIP_WIDTH + 12, width: BUBBLE, height: BUBBLE, top: Math.max(0, Math.min(height - BUBBLE, fingerY - BUBBLE / 2)) }}
        >
          <Text className="text-3xl font-bold text-foreground">{index.letters[current]}</Text>
        </View>
      ) : null}
      <View
        // A plain view may be flattened away on native, and the touch would reach the list under it.
        collapsable={false}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        // touch-none: on the web, a finger here must not pan the page.
        className="web:cursor-pointer web:select-none web:touch-none"
        style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: STRIP_WIDTH }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          top.current = e.nativeEvent.pageY - e.nativeEvent.locationY;
          follow(e.nativeEvent.pageY, true);
        }}
        onResponderMove={(e) => follow(e.nativeEvent.pageY, false)}
        onResponderRelease={() => setFingerY(null)}
        onResponderTerminate={() => setFingerY(null)}
        accessibilityLabel={t('library.jumpToLetter')}
        accessibilityValue={current >= 0 ? { text: index.letters[current] } : undefined}
        {...moveProps((delta) => jump(Math.max(0, Math.min(count - 1, current + delta))))}
      >
        {/* Not touchable: the touch's target stays the strip itself. */}
        <View pointerEvents="none" className="flex-1">
          {index.letters.map((letter, i) => (
            <View key={letter} className="flex-1 items-center justify-center">
              <Text className="text-[10px] font-semibold text-primary">{i % step ? '•' : letter}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
