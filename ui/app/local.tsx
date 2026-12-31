import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { areaColor } from '../src/theme/plumage';
import { PlumageCover } from '../src/components/PlumageCover';
import { useBulkUpload, useLocalSongs } from '../src/query/local';
import { TrackList } from '../src/components/TrackList';
import { UploadDropzone } from '../src/components/UploadDropzone';
import { UploadProgress } from '../src/components/UploadProgress';
import { LocalTrackEditModal } from '../src/components/LocalTrackEditModal';
import { ContextPlayButton } from '../src/components/ContextPlayButton';
import { MediaHeader } from '../src/components/MediaHeader';
import { WIDE_BREAKPOINT } from '../src/theme/layout';
import { EmptyState, ErrorState, Loading } from '../src/components/ui';
import { usePlayer } from '../src/audio/store';
import { Song } from '../src/api/subsonic/types';
import { formatDuration } from '../src/utils/format';
import { useT } from '../src/i18n/store';

/**
 * Local tracks: a virtual playlist of files the user uploaded from the web
 * (drag-and-drop of files or whole folders). Owner can play, add to playlists, and edit (rename / cover).
 */
export default function Local() {
  const t = useT();
  const { title, artist } = useLocalSearchParams<{ title?: string; artist?: string }>();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const q = useLocalSongs();
  const upload = useBulkUpload();
  const playSongs = usePlayer((s) => s.playSongs);
  const [editing, setEditing] = useState<Song | null>(null);

  const songs = q.data ?? [];
  const totalDuration = songs.reduce((n, s) => n + (s.duration ?? 0), 0);

  const Header = (
    <MediaHeader
      fluid
      cover={(size) => <PlumageCover area="local" size={size} rounded={wide ? 6 : 16} />}
      tint={areaColor.local}
      title={t('media.local.title')}
      meta={`${t('media.local.trackCount', { count: songs.length })} · ${formatDuration(totalDuration)}`}
      actions={
        songs.length > 0 ? (
          <ContextPlayButton songs={songs} onStart={() => playSongs(songs, 0)} accessibilityLabel={t('media.local.play')} />
        ) : undefined
      }
    >
      {title ? (
        <Text className="pb-3 text-sm text-muted">
          {t('media.local.lookingFor', { name: artist ? `${title} (${artist})` : title })}
        </Text>
      ) : null}
      <UploadDropzone onFiles={upload.start} busy={!!upload.state?.running} />
      {upload.state ? <UploadProgress state={upload.state} onCancel={upload.cancel} onDismiss={upload.dismiss} /> : null}
    </MediaHeader>
  );

  return (
    <>
      <Stack.Screen options={{ title: t('media.local.title'), headerShown: !wide }} />
      <View className="flex-1 bg-background">
        {q.isLoading ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState message={t('media.local.loadError')} onRetry={q.refetch} />
        ) : songs.length === 0 ? (
          <View className="flex-1">
            {Header}
            <EmptyState icon="cloud-upload-outline" title={t('media.local.empty')} subtitle={t('media.local.emptySubtitle')} />
          </View>
        ) : (
          <TrackList
            songs={songs}
            header={Header}
            refreshing={q.isRefetching}
            onRefresh={q.refetch}
            onEditTrack={setEditing}
          />
        )}
      </View>
      <LocalTrackEditModal song={editing} onClose={() => setEditing(null)} />
    </>
  );
}
