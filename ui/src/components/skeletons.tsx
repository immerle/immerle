import { View } from 'react-native';
import { HeroBackdrop } from './HeroBackdrop';
import { Skeleton } from './ui';

/** Track rows about to load, in the shape of `TrackRow`. */
export function TrackRowsSkeleton({ count = 6, artwork = true }: { count?: number; artwork?: boolean }) {
  return (
    <View aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className="flex-row items-center gap-3 px-4 py-2">
          <Skeleton style={artwork ? { width: 48, height: 48 } : { width: 28, height: 14 }} />
          <View className="flex-1 gap-2 py-1">
            <Skeleton style={{ width: `${45 - (i % 3) * 8}%`, height: 14 }} />
            <Skeleton style={{ width: '22%', height: 12 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** An album or playlist page about to load. */
export function MediaPageSkeleton({ wide, artwork, height, cover }: { wide: boolean; artwork?: boolean; height: number; cover: number }) {
  return (
    <View className="flex-1 bg-background">
      <HeroBackdrop height={height}>
        <View className={`px-4 pb-5 ${wide ? 'flex-row items-end gap-5' : 'items-center gap-3'}`}>
          <Skeleton style={{ width: cover, height: cover }} />
          <View className={wide ? 'min-w-0 flex-1 gap-2' : 'items-center gap-2'}>
            <Skeleton style={{ width: wide ? 320 : 220, height: wide ? 44 : 30 }} />
            <Skeleton style={{ width: wide ? 200 : 160, height: 16 }} />
          </View>
        </View>
      </HeroBackdrop>
      <View className="px-4 py-4">
        <Skeleton radius={28} style={{ width: 56, height: 56 }} />
      </View>
      <TrackRowsSkeleton artwork={artwork} />
    </View>
  );
}

/** Carousels about to load, titles included. */
export function TileRowsSkeleton({ rows = 2, size }: { rows?: number; size: number }) {
  return (
    <View aria-hidden className="overflow-hidden">
      {Array.from({ length: rows }, (_, r) => (
        <View key={r} className="px-4 pt-6">
          <Skeleton style={{ width: 180, height: 20 }} />
          <View className="flex-row pt-3">
            {Array.from({ length: 12 }, (_, i) => (
              <View key={i} className="mr-3">
                <Skeleton radius={12} style={{ width: size, height: size }} />
                <Skeleton style={{ marginTop: 8, width: size * 0.7, height: 14 }} />
                <Skeleton style={{ marginTop: 6, width: size * 0.45, height: 12 }} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
