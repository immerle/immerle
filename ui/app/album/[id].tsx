import { Text, useWindowDimensions, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { heading } from '../../src/utils/heading';
import { TextLink } from '../../src/components/LinkPressable';
import { useAlbum } from '../../src/query/library';
import { Song } from '../../src/api/subsonic/types';
import { useAuth } from '../../src/auth/store';
import { useOfflineCatalog } from '../../src/offline/catalog';
import { CoverArt } from '../../src/components/CoverArt';
import { HeroBackdrop } from '../../src/components/HeroBackdrop';
import { MediaPageSkeleton } from '../../src/components/skeletons';
import { TrackList } from '../../src/components/TrackList';
import { SelectionBar, useTrackSelection } from '../../src/components/TrackSelection';
import { ErrorState, IconButton } from '../../src/components/ui';
import { ContextPlayButton } from '../../src/components/ContextPlayButton';
import { DownloadButton } from '../../src/components/DownloadButton';
import { usePlayer } from '../../src/audio/store';
import { useStartRadio } from '../../src/query/sonic';
import { useColors } from '../../src/theme/colors';
import { formatDuration } from '../../src/utils/format';
import { useT } from '../../src/i18n/store';
import { useWebTitle } from '../../src/utils/documentTitle';
import { text } from '../../src/theme/text';

const NO_SONGS: Song[] = [];

/** Album detail: an immersive Spotify-style hero + virtualized track list. */
export default function AlbumDetail() {
  const t = useT();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 640;
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useAuth((s) => s.client);
  const q = useAlbum(id);
  const cached = useOfflineCatalog((s) => s.albums[id]);
  const playSongs = usePlayer((s) => s.playSongs);
  const playShuffled = usePlayer((s) => s.playShuffled);
  const shuffleOn = usePlayer((s) => s.shuffle);
  const radio = useStartRadio();
  useWebTitle(q.data?.name);
  const selection = useTrackSelection(q.data?.song ?? cached?.songs ?? NO_SONGS);

  if (q.isLoading && !cached) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <MediaPageSkeleton wide={wide} height={wide ? 300 : 360 + insets.top} cover={wide ? 196 : 150} artwork={false} />
        {!wide ? (
          <View className="absolute left-4 z-10" style={{ top: insets.top + 8 }}>
            <IconButton name="chevron-back" size={24} color="#fff" onPress={() => router.back()} accessibilityLabel={t('components.admin.back')} />
          </View>
        ) : null}
      </>
    );
  }
  if ((q.isError || !q.data) && !cached) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <ErrorState message={t('media.album.notFound')} onRetry={q.refetch} />
      </>
    );
  }

  // Prefer live data; fall back to the offline snapshot (from downloading the
  // whole album) when the server can't be reached.
  const album = q.data ?? { id: cached!.id, name: cached!.name, artist: cached!.artist, artistId: cached!.artistId, year: cached!.year, coverArt: cached!.coverArt, song: cached!.songs };
  const songs = album.song ?? [];
  const totalDuration = songs.reduce((n, s) => n + (s.duration ?? 0), 0);
  const coverUrl = client?.coverArtUrl(album.coverArt, 700);

  const playAll = () => songs.length && playSongs(songs, 0);
  const shuffle = () => playShuffled(songs);

  const Header = (
    <View>
      <HeroBackdrop url={coverUrl} height={wide ? 300 : 360 + insets.top}>
        {!wide ? (
          <View className="absolute left-4 z-10" style={{ top: insets.top + 8 }}>
            <IconButton name="chevron-back" size={24} color="#fff" onPress={() => router.back()} accessibilityLabel={t('components.admin.back')} />
          </View>
        ) : null}
        <View className={`px-4 pb-5 ${wide ? 'flex-row items-end gap-5' : 'items-center gap-3'}`}>
          <View className="rounded-md shadow-2xl" style={{ elevation: 8 }}>
            <CoverArt coverArt={album.coverArt} size={wide ? 196 : 150} rounded="rounded-md" />
          </View>
          <View className={wide ? 'min-w-0 flex-1' : 'items-center'}>
            <Text {...heading(1)}
              numberOfLines={2}
              className={wide ? text.heroWide : `text-center ${text.hero}`}
            >
              {album.name}
            </Text>
            <Text className={`pt-3 text-sm text-white/90 ${wide ? '' : 'text-center'}`}>
              <TextLink className="font-bold" href={album.artistId ? `/artist/${album.artistId}` : undefined}>
                {album.artist}
              </TextLink>
              {album.year ? ` · ${album.year}` : ''} · {t('media.album.trackCount', { count: songs.length })} · {formatDuration(totalDuration)}
            </Text>
          </View>
        </View>
      </HeroBackdrop>

      <View className="flex-row items-center gap-5 px-4 py-4">
        <ContextPlayButton songs={songs} onStart={playAll} accessibilityLabel={t('media.album.play')} />
        <IconButton name="shuffle" size={26} color={shuffleOn ? colors.primary : colors.muted} onPress={shuffle} accessibilityLabel={t('media.album.shuffle')} />
        {radio.available ? (
          <IconButton name="radio-outline" size={26} color={colors.muted} onPress={() => void radio.start([album.id])} accessibilityLabel={t('media.album.radio')} />
        ) : null}
        <DownloadButton
          songs={songs}
          size={26}
          snapshot={{ type: 'album', id: album.id, name: album.name, artist: album.artist, artistId: album.artistId, year: album.year, coverArt: album.coverArt }}
        />
      </View>
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View className="flex-1 bg-background">
        {selection.active ? (
          <View style={{ paddingTop: insets.top + 8 }}>
            <SelectionBar selection={selection} />
          </View>
        ) : null}
        <TrackList songs={songs} showArtwork={false} hideArtist={album.artist} header={Header} refreshing={q.isRefetching} onRefresh={q.refetch} selection={selection} />
      </View>
    </>
  );
}
