import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { activeLineIndex, LyricLine } from '../lyrics/lyrics';

/** Where the current line sits, as a share of the height. */
const FOCUS = 0.35;

/**
 * Lyrics view for the full-screen player. For synced lyrics it highlights the
 * current line and keeps it at the same height; for unsynced lyrics it's just
 * scrollable text. Blank synced lines (instrumental breaks) render as a ♪ so
 * the timeline stays visible.
 */
export function Lyrics({
  lines,
  synced,
  positionMs,
  large,
}: {
  lines: LyricLine[];
  synced: boolean;
  positionMs: number;
  /** Desktop: there is room to read from a distance. */
  large?: boolean;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<number[]>([]);
  const [height, setHeight] = useState(0);
  const active = synced ? activeLineIndex(lines, positionMs) : -1;

  useEffect(() => {
    if (active < 0) return;
    const y = offsets.current[active];
    if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - height * FOCUS), animated: true });
  }, [active, height]);

  const size = !synced ? 'py-1 text-lg' : large ? 'py-2.5 text-3xl font-bold tracking-tight' : 'py-2 text-2xl font-bold tracking-tight';
  return (
    <ScrollView ref={scrollRef} className="flex-1" showsVerticalScrollIndicator={false} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {/* Room below, so that the last lines can reach the focus height too. */}
      <View className="pt-4" style={{ paddingBottom: synced ? height * (1 - FOCUS) : 24 }}>
        {lines.map((line, i) => (
          <Text
            key={i}
            onLayout={(e) => {
              offsets.current[i] = e.nativeEvent.layout.y;
            }}
            className={`${size} ${!synced || i === active ? 'text-foreground' : 'text-foreground/50'}`}
          >
            {line.text || '♪'}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}
