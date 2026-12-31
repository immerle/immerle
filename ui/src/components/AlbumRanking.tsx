import { Text, View } from 'react-native';
import { Album } from '../api/subsonic/types';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { useContentWidth } from '../theme/useContentWidth';
import { chunk } from '../utils/chunk';
import { CoverArt } from './CoverArt';
import { LinkPressable } from './LinkPressable';

const PER_COLUMN = 4;

/** Most played albums, as the ranking it is: read down each column. */
export function AlbumRanking({ albums }: { albums: Album[] }) {
  const width = useContentWidth();
  const columns = width >= 1200 ? 3 : width >= WIDE_BREAKPOINT ? 2 : 1;
  return (
    <View className="flex-row gap-2 px-2">
      {chunk(albums.slice(0, columns * PER_COLUMN), PER_COLUMN).map((column, c) => (
        <View key={c} className="min-w-0 flex-1">
          {column.map((album, i) => (
            <LinkPressable
              key={album.id}
              href={`/album/${album.id}`}
              className="flex-row items-center gap-3 rounded-md px-2 py-1.5 web:hover:bg-surface-alt active:bg-surface-alt"
            >
              <Text className="w-6 text-center text-base font-bold text-muted" style={{ fontVariant: ['tabular-nums'] }}>
                {c * PER_COLUMN + i + 1}
              </Text>
              <CoverArt coverArt={album.coverArt} size={52} rounded="rounded-md" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-sm font-semibold text-foreground">{album.name}</Text>
                <Text numberOfLines={1} className="text-xs text-muted">{album.artist}</Text>
              </View>
            </LinkPressable>
          ))}
        </View>
      ))}
    </View>
  );
}
