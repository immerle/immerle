import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, Switch, Text, useWindowDimensions, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import DraggableFlatList, { RenderItemParams, ScaleDecorator } from 'react-native-draggable-flatlist';
import { MediaHeader } from '../../src/components/MediaHeader';
import { WIDE_BREAKPOINT } from '../../src/theme/layout';
import { DragHandle } from '../../src/components/DragHandle';
import {
  useDeletePlaylist,
  usePlaylist,
  useRenamePlaylist,
  useReorderPlaylist,
  useSetPlaylistCover,
  useSetPlaylistPublic,
  useSubscriptionMutations,
  setResolvedPlaylistTrack,
} from '../../src/query/playlists';
import { useOfflineCatalog } from '../../src/offline/catalog';
import { PlaylistCover } from '../../src/components/PlaylistCover';
import { MediaPageSkeleton } from '../../src/components/skeletons';
import { TrackList } from '../../src/components/TrackList';
import { Badge, Button, ErrorState, Field, IconButton } from '../../src/components/ui';
import { ContextPlayButton } from '../../src/components/ContextPlayButton';
import { DownloadButton } from '../../src/components/DownloadButton';
import { usePlayer } from '../../src/audio/store';
import { useAutoDj } from '../../src/query/sonic';
import { useAuth } from '../../src/auth/store';
import { useAddCollaborator } from '../../src/query/social';
import { Song } from '../../src/api/subsonic/types';
import { formatDuration } from '../../src/utils/format';
import { useColors } from '../../src/theme/colors';
import { useT } from '../../src/i18n/store';
import { confirm } from '../../src/utils/confirm';
import { autoPlaylistName, autoPlaylistSource } from '../../src/i18n/autoPlaylists';
import { useToast } from '../../src/stores/toast';
import { useWebTitle } from '../../src/utils/documentTitle';

// DraggableFlatList needs a stable per-track key that isn't just position — and a
// track id alone isn't unique if it appears twice. Assigned once on load into edit state.
type EditableSong = Song & { _key: string };

/**
 * Playlist detail with full CRUD. View mode plays the playlist; edit mode lets
 * the user rename, drag-reorder and remove tracks, then persists the new order
 * in one rewrite. Delete removes the whole playlist.
 */
export default function PlaylistDetail() {
  const t = useT();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const q = usePlaylist(id);
  const cached = useOfflineCatalog((s) => s.playlists[id]);
  const rename = useRenamePlaylist();
  const reorder = useReorderPlaylist();
  const del = useDeletePlaylist();
  const playSongs = usePlayer((s) => s.playSongs);
  const playShuffled = usePlayer((s) => s.playShuffled);
  const shuffleOn = usePlayer((s) => s.shuffle);
  const autoDj = useAutoDj();

  const client = useAuth((s) => s.client);
  const username = useAuth((s) => s.client?.username);
  const canCollaborate = useAuth((s) => s.client?.has('collaborativePlaylists') ?? false);
  const canPublic = useAuth((s) => s.client?.has('publicPlaylists') ?? false);
  const addCollaborator = useAddCollaborator();
  const setPublic = useSetPlaylistPublic();
  const setCover = useSetPlaylistCover();
  const { subscribe, unsubscribe } = useSubscriptionMutations();

  const [coverOpen, setCoverOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [ordered, setOrdered] = useState<EditableSong[]>([]);
  const [collaborator, setCollaborator] = useState('');
  const [isPublic, setIsPublic] = useState(false);

  useEffect(() => {
    if (q.data) {
      setName(q.data.name);
      setOrdered((q.data.entry ?? []).map((s, i) => ({ ...s, _key: `${s.id}#${i}` })));
      setIsPublic(!!q.data.public);
    }
  }, [q.data]);
  useWebTitle(q.data ? autoPlaylistName(t, q.data.autoPlaylistKind, q.data.name) : undefined);

  if (q.isLoading && !cached) return <MediaPageSkeleton wide={wide} height={wide ? 300 : 260} cover={wide ? 196 : 180} />;
  if ((q.isError || !q.data) && !cached) return <ErrorState message={t('media.playlist.notFound')} onRetry={q.refetch} />;

  // Falls back to the offline snapshot when the server is unreachable; that path is
  // read-only since edit/subscribe/collaborator mutations can't work offline.
  const offline = !q.data && !!cached;
  const playlist = q.data ?? { id, name: cached!.name, coverArt: cached!.coverArt, entry: cached!.songs, autoPlaylistKind: undefined };
  // A server-generated playlist ("Top du mois", "Découvertes"...) shows a
  // translated label instead of the raw (French-only) stored name; anything
  // else (user-created, genre/decade, hub-imported) is shown as-is.
  const displayName = autoPlaylistName(t, playlist.autoPlaylistKind, playlist.name);
  const source = autoPlaylistSource(t, playlist.autoPlaylistKind);
  const songs = playlist.entry ?? [];
  const totalDuration = songs.reduce((n, s) => n + (s.duration ?? 0), 0);
  // Some servers omit `owner` for one's own playlists, so a missing owner counts as
  // owned. Federated playlists are never "owned" — `owner` is just internal
  // attribution — so they stay read-only/subscribable regardless of that field.
  const isOwner = !offline && !playlist.federated && (playlist.owner ? playlist.owner === username : true);

  const togglePublic = (next: boolean) => {
    setIsPublic(next);
    setPublic.mutate({ id, isPublic: next }, { onError: () => setIsPublic(!next) });
  };

  // Unresolved federated track: resolve now (local catalog, then providers) and
  // play in place, keeping the rest of the queue intact. Any other unresolved
  // track hit later in the queue resolves itself the same way — see
  // resolveAndPlayUnresolved in audio/store.ts.
  const playUnresolved = async (song: Song, index: number) => {
    if (!client) return;
    try {
      const resolved = await client.resolvePlaylistTrack(id, index);
      setResolvedPlaylistTrack(id, index, resolved);
      playSongs([...songs.slice(0, index), resolved, ...songs.slice(index + 1)], index, id);
    } catch {
      useToast.getState().warning(t('media.playlist.resolveErrorMessage'), {
        label: t('media.playlist.resolveErrorCta'),
        onPress: () => router.push({ pathname: '/local', params: { title: song.title, artist: song.artist ?? '' } }),
      });
    }
  };

  const pickPhoto = async () => {
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (res.canceled || !res.assets?.length) return;
    const asset = res.assets[0];
    setCover.mutate(
      { id, uri: asset.uri, mime: asset.mimeType ?? 'image/jpeg' },
      { onSuccess: () => setCoverOpen(false) },
    );
  };

  // Opened from a direct link there is nothing to go back to: land on Home
  // rather than staying on a playlist that is gone.
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const confirmUnsubscribe = () =>
    confirm({
      title: t('media.playlist.unsubscribeTitle'),
      message: t('media.playlist.unsubscribeMessage', { name: displayName }),
      confirmLabel: t('media.playlist.unsubscribeConfirm'),
      onConfirm: () => unsubscribe.mutate(id, { onSuccess: leave }),
    });

  const removeSong = (key: string) => {
    setOrdered((prev) => prev.filter((s) => s._key !== key));
  };

  const save = async () => {
    if (name.trim() && name.trim() !== playlist.name) {
      await rename.mutateAsync({ id, name: name.trim() });
    }
    const changed =
      ordered.length !== songs.length ||
      ordered.some((s, i) => s.id !== songs[i]?.id);
    if (changed) {
      await reorder.mutateAsync({ id, ordered });
    }
    setEditing(false);
  };

  const confirmDelete = () =>
    confirm({
      title: t('media.playlist.deleteTitle'),
      message: t('media.playlist.deleteMessage', { name: displayName }),
      confirmLabel: t('media.playlist.deleteConfirm'),
      onConfirm: () => del.mutate(id, { onSuccess: leave }),
    });

  const Header = (
    <MediaHeader
      cover={(size) => (
        <Pressable onPress={isOwner ? () => setCoverOpen(true) : undefined} disabled={!isOwner}>
          <PlaylistCover
            coverArt={playlist.coverArt}
            covers={songs.slice(0, 4).map((s) => s.coverArt)}
            size={size}
            rounded={wide ? 'rounded-md' : 'rounded-xl'}
          />
        </Pressable>
      )}
      backdropUrl={client?.coverArtUrl(playlist.coverArt ?? songs[0]?.coverArt, 700)}
      title={displayName}
      titleField={editing ? <Field value={name} onChangeText={setName} placeholder={t('media.playlist.namePlaceholder')} /> : undefined}
      meta={[t('media.playlist.trackCount', { count: songs.length }), formatDuration(totalDuration), source].filter(Boolean).join(' · ')}
      badges={
        (!isOwner && playlist.subscribed) || playlist.public ? (
          <>
            {!isOwner && playlist.subscribed ? <Badge label={t('media.playlist.subscriptionBadge')} /> : null}
            {playlist.public ? <Badge label={t('media.playlist.publicBadge')} tone="primary" /> : null}
          </>
        ) : undefined
      }
      actions={
        editing ? undefined : (
          <>
            <ContextPlayButton
              songs={songs}
              onStart={() => {
                if (songs[0].unresolved) void playUnresolved(songs[0], 0);
                else playSongs(songs, 0, id);
              }}
              accessibilityLabel={t('media.playlist.play')}
            />
            <IconButton
              name="shuffle"
              size={24}
              color={shuffleOn ? colors.primary : colors.muted}
              disabled={!songs.length}
              onPress={() => void playShuffled(songs)}
              accessibilityLabel={t('media.liked.shuffle')}
            />
            {autoDj.available && songs.length > 2 ? (
              <IconButton
                name="pulse-outline"
                size={24}
                color={colors.muted}
                disabled={autoDj.busy}
                onPress={() => void autoDj.play(songs)}
                accessibilityLabel={t('media.playlist.autoDj')}
              />
            ) : null}
            <DownloadButton songs={songs} size={24} snapshot={{ type: 'playlist', id: playlist.id, name: displayName, coverArt: playlist.coverArt }} />
          {isOwner ? (
            <IconButton name="create-outline" size={24} color={colors.muted} onPress={() => setEditing(true)} accessibilityLabel={t('media.playlist.edit')} />
          ) : offline ? null : playlist.subscribed ? (
            <IconButton name="heart-dislike-outline" size={24} color={colors.danger} onPress={confirmUnsubscribe} accessibilityLabel={t('media.playlist.unsubscribe')} />
          ) : (
            <IconButton
              name="heart-outline"
              size={24}
              color={colors.primary}
              disabled={subscribe.isPending}
              onPress={() => subscribe.mutate(id)}
              accessibilityLabel={t('media.playlist.subscribe')}
            />
          )}
          </>
        )
      }
    >
      {editing ? (
        <View className="w-full gap-2 pt-1">
          {canPublic ? (
            <View className="flex-row items-center justify-between rounded-xl bg-surface px-3 py-2">
              <View className="flex-1">
                <Text className="text-base text-foreground">{t('media.playlist.publicToggle')}</Text>
                <Text className="text-xs text-muted">{t('media.playlist.publicHint')}</Text>
              </View>
              <Switch accessibilityLabel={t('media.playlist.publicToggle')} value={isPublic} onValueChange={togglePublic} trackColor={{ true: colors.primary, false: colors.border }} />
            </View>
          ) : null}
          {canCollaborate ? (
            <View className="flex-row items-end gap-2">
              <View className="flex-1">
                <Field
                  label={t('media.playlist.collaborator')}
                  placeholder={t('media.playlist.usernamePlaceholder')}
                  autoCapitalize="none"
                  value={collaborator}
                  onChangeText={setCollaborator}
                />
              </View>
              <Button
                title={t('media.playlist.add')}
                loading={addCollaborator.isPending}
                onPress={() =>
                  collaborator.trim() &&
                  addCollaborator.mutate(
                    { playlistId: id, username: collaborator.trim() },
                    { onSuccess: () => setCollaborator('') },
                  )
                }
              />
            </View>
          ) : null}
          {wide ? <Button title={t('components.sidebar.cancel')} variant="secondary" onPress={() => setEditing(false)} /> : null}
          <Button title={t('media.playlist.save')} icon="checkmark" loading={reorder.isPending || rename.isPending} onPress={save} />
          <Button title={t('media.playlist.delete')} icon="trash-outline" variant="danger" onPress={confirmDelete} />
        </View>
      ) : null}
    </MediaHeader>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: displayName,
          headerShown: !wide,
          headerRight: () =>
            editing ? (
              <IconButton name="close" accessibilityLabel={t('a11y.close')} color={colors.primary} onPress={() => setEditing(false)} />
            ) : null,
        }}
      />
      <View className="flex-1 bg-background">
        {editing ? (
          <DraggableFlatList<EditableSong>
            data={ordered}
            keyExtractor={(s) => s._key}
            onDragEnd={({ data }) => setOrdered(data)}
            ListHeaderComponent={Header}
            renderItem={({ item, drag, isActive }: RenderItemParams<EditableSong>) => (
              <ScaleDecorator>
                <View className={`flex-row items-center gap-2 px-3 py-2 ${isActive ? 'bg-surface-alt' : ''}`}>
                  <DragHandle drag={drag} disabled={isActive} accessibilityLabel={t('media.playlist.reorderHandle')} />
                  <View className="flex-1">
                    <Text numberOfLines={1} className="text-base text-foreground">
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} className="text-sm text-muted">
                      {item.artist}
                    </Text>
                  </View>
                  <IconButton name="remove-circle" accessibilityLabel={t('a11y.removeTrack', { title: item.title })} size={22} color={colors.danger} onPress={() => removeSong(item._key)} />
                </View>
              </ScaleDecorator>
            )}
            contentContainerStyle={{ paddingBottom: 24 }}
          />
        ) : (
          <TrackList
            songs={songs}
            header={Header}
            refreshing={q.isRefetching}
            onRefresh={q.refetch}
            onPlayUnresolved={playUnresolved}
            playlistId={id}
          />
        )}
      </View>

      <Modal visible={coverOpen} transparent animationType="fade" onRequestClose={() => setCoverOpen(false)}>
        <View className="flex-1 items-center justify-center bg-black/90 px-6">
          <View className="absolute right-4 top-12">
            <IconButton name="close" size={32} color="#fff" onPress={() => setCoverOpen(false)} accessibilityLabel={t('media.playlist.cover.close')} />
          </View>
          <PlaylistCover
            coverArt={playlist.coverArt}
            covers={songs.slice(0, 4).map((s) => s.coverArt)}
            size={280}
            rounded="rounded-2xl"
          />
          <View className="mt-8 w-full max-w-sm gap-3">
            <Button
              title={t('media.playlist.cover.create')}
              icon="color-palette-outline"
              onPress={() => {
                setCoverOpen(false);
                router.push(`/playlist/cover/${id}`);
              }}
            />
            <Button
              title={t('media.playlist.cover.pick')}
              icon="image-outline"
              variant="secondary"
              loading={setCover.isPending}
              onPress={pickPhoto}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}
