import { useWindowDimensions, View } from 'react-native';
import { Stack } from 'expo-router';
import { areaColor } from '../src/theme/plumage';
import { PlumageCover } from '../src/components/PlumageCover';
import { MediaHeader } from '../src/components/MediaHeader';
import { WIDE_BREAKPOINT } from '../src/theme/layout';
import { useStarred } from '../src/query/library';
import { MediaPageSkeleton } from '../src/components/skeletons';
import { TrackList } from '../src/components/TrackList';
import { ContextPlayButton } from '../src/components/ContextPlayButton';
import { EmptyState, ErrorState, IconButton } from '../src/components/ui';
import { usePlayer } from '../src/audio/store';
import { formatDuration } from '../src/utils/format';
import { useColors } from '../src/theme/colors';
import { useT } from '../src/i18n/store';

/** Liked-songs virtual playlist backed by Subsonic `getStarred2`. Read-only: play / shuffle, no CRUD. */
export default function Liked() {
  const t = useT();
  const colors = useColors();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const q = useStarred();
  const playSongs = usePlayer((s) => s.playSongs);
  const playShuffled = usePlayer((s) => s.playShuffled);
  const shuffleOn = usePlayer((s) => s.shuffle);

  const songs = q.data?.song ?? [];
  const totalDuration = songs.reduce((n, s) => n + (s.duration ?? 0), 0);

  const Header = (
    <MediaHeader
      cover={(size) => <PlumageCover area="liked" size={size} rounded={wide ? 6 : 16} />}
      tint={areaColor.liked}
      title={t('media.liked.title')}
      meta={`${t('media.liked.trackCount', { count: songs.length })} · ${formatDuration(totalDuration)}`}
      actions={
        <>
          <ContextPlayButton songs={songs} onStart={() => playSongs(songs, 0)} accessibilityLabel={t('media.liked.play')} />
          <IconButton
            name="shuffle"
            size={26}
            color={shuffleOn ? colors.primary : colors.muted}
            onPress={() => playShuffled(songs)}
            accessibilityLabel={t('media.liked.shuffle')}
          />
        </>
      }
    />
  );

  return (
    <>
      <Stack.Screen options={{ title: t('media.liked.title'), headerShown: !wide }} />
      <View className="flex-1 bg-background">
        {q.isLoading ? (
          <MediaPageSkeleton wide={wide} height={wide ? 300 : 260} cover={wide ? 196 : 180} />
        ) : q.isError ? (
          <ErrorState message={t('media.liked.loadError')} onRetry={q.refetch} />
        ) : songs.length === 0 ? (
          <View className="flex-1">
            {Header}
            <EmptyState icon="heart-outline" title={t('media.liked.empty')} subtitle={t('media.liked.emptySubtitle')} />
          </View>
        ) : (
          <TrackList songs={songs} header={Header} refreshing={q.isRefetching} onRefresh={q.refetch} />
        )}
      </View>
    </>
  );
}
