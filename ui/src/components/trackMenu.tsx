import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { create } from 'zustand';
import { router } from 'expo-router';
import { Song } from '../api/subsonic/types';
import { CoverArt } from './CoverArt';
import { Ionicon } from './Ionicon';
import { Field } from './ui';
import { usePlayer } from '../audio/store';
import { useAddToPlaylist, useCreatePlaylist, usePlaylists } from '../query/playlists';
import { useAddToHallOfFame } from '../query/hallOfFame';
import { useSongSonic, useStartRadio } from '../query/sonic';
import { sonicSummary } from '../utils/sonic';
import { useAuth } from '../auth/store';
import { useTrackEditor } from './TrackEditor';
import { useDownloads } from '../offline/store';
import { isSupported as offlineSupported } from '../offline/fs';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { autoPlaylistName } from '../i18n/autoPlaylists';
import { useToast } from '../stores/toast';
import { tError } from '../i18n';
import { MenuAnchor, placeMenu } from '../utils/menuAnchor';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { text } from '../theme/text';

const MENU_WIDTH = 300;

/** Global target for the contextual track menu. */
interface TrackMenuState {
  song: Song | null;
  /** Optional "Edit" callback, set per-open (e.g. on the local library screen). */
  onEdit?: (song: Song) => void;
  /** Where to open on a wide screen; without it, a sheet at the bottom. */
  anchor?: MenuAnchor;
  /** Lists with multi-selection: "Select" enters it with this track. */
  onSelect?: () => void;
  /** The tracks "Get info" edits (admin): the selection when this track is in it. */
  editIds?: string[];
  open: (song: Song, opts?: TrackMenuOptions) => void;
  close: () => void;
}

type TrackMenuOptions = Pick<TrackMenuState, 'onEdit' | 'anchor' | 'onSelect' | 'editIds'>;

export const useTrackMenu = create<TrackMenuState>((set) => ({
  song: null,
  onEdit: undefined,
  open: (song, opts) => set({ song, onEdit: opts?.onEdit, anchor: opts?.anchor, onSelect: opts?.onSelect, editIds: opts?.editIds }),
  close: () => set({ song: null, onEdit: undefined, anchor: undefined, onSelect: undefined, editIds: undefined }),
}));

interface ActionProps {
  icon: string;
  label: string;
  onPress: () => void;
  tone?: 'default' | 'danger';
}

function Action({ icon, label, onPress, tone = 'default' }: ActionProps) {
  const { width } = useWindowDimensions();
  const compact = useTrackMenu((s) => !!s.anchor) && width >= WIDE_BREAKPOINT;
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="menuitem"
      className={`flex-row items-center ${compact ? 'gap-3 px-4 py-2.5' : 'gap-4 px-5 py-4'} web:hover:bg-surface-alt active:bg-surface-alt`}
    >
      <Ionicon name={icon} size={compact ? 18 : 22} color={tone === 'danger' ? colors.danger : colors.foreground} />
      <Text className={`${compact ? 'text-sm' : 'text-base'} ${tone === 'danger' ? 'text-danger' : 'text-foreground'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Root-mounted contextual menu for a track. Offers playback queue actions, an
 * "add to playlist" sub-flow, and navigation to the album/artist. Rendered once
 * at the app root; opened from anywhere via `useTrackMenu().open(song)`.
 */
export function TrackMenu() {
  const t = useT();
  const song = useTrackMenu((s) => s.song);
  const onEdit = useTrackMenu((s) => s.onEdit);
  const onSelect = useTrackMenu((s) => s.onSelect);
  const editIds = useTrackMenu((s) => s.editIds);
  const canEditTags = useAuth((s) => s.client?.has('libraryAdmin') ?? false);
  const openEditor = useTrackEditor((s) => s.open);
  const close = useTrackMenu((s) => s.close);
  const playNext = usePlayer((s) => s.playNext);
  const enqueue = usePlayer((s) => s.enqueue);
  const canOffline = useAuth((s) => s.client?.isFeatureEnabled('offlineDownloads') ?? false) && offlineSupported;
  const canHallOfFame = useAuth((s) => s.client?.isFeatureEnabled('hallOfFame') ?? false);
  const addToHallOfFame = useAddToHallOfFame();
  const radio = useStartRadio();
  const sonic = useSongSonic(song);
  const downloaded = useDownloads((s) => (song ? !!s.entries[song.id] : false));
  const downloading = useDownloads((s) => (song ? s.progress[song.id] != null : false));
  const [picker, setPicker] = useState(false);
  const window = useWindowDimensions();
  const requested = useTrackMenu((s) => s.anchor);
  const anchor = window.width >= WIDE_BREAKPOINT ? requested : undefined;
  const [height, setHeight] = useState(0);

  if (!song) return null;

  const dismiss = () => {
    setPicker(false);
    close();
  };

  return (
    <Modal transparent animationType={anchor ? 'none' : 'slide'} visible onRequestClose={dismiss}>
      <Pressable className={anchor ? 'flex-1' : 'flex-1 justify-end bg-black/50'} onPress={dismiss}>
        <Pressable
          className={anchor ? 'absolute overflow-hidden rounded-xl border border-border bg-surface pb-1 pt-3 shadow-2xl' : 'rounded-t-3xl bg-surface pb-8 pt-2'}
          // Hidden until measured: its height decides where it goes.
          style={anchor ? { width: MENU_WIDTH, opacity: height ? 1 : 0, ...placeMenu(anchor, { width: MENU_WIDTH, height }, window) } : undefined}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          onPress={(e) => e.stopPropagation()}
        >
          {anchor ? null : (
            <View className="mb-2 items-center pt-1">
              <View className="h-1 w-10 rounded-full bg-border" />
            </View>
          )}

          <View className="flex-row items-center gap-3 border-b border-border px-5 pb-3">
            <CoverArt coverArt={song.coverArt} size={48} rounded="rounded-md" />
            <View className="flex-1">
              <Text numberOfLines={1} className={text.card}>
                {song.title}
              </Text>
              <Text numberOfLines={1} className="text-sm text-muted">
                {song.artist}
              </Text>
              {sonic.data ? (
                <Text numberOfLines={1} className="pt-0.5 text-xs text-muted">
                  {sonicSummary(t, sonic.data)}
                </Text>
              ) : null}
            </View>
          </View>

          {picker ? (
            <PlaylistPicker song={song} onDone={dismiss} />
          ) : (
            <View>
              <Action
                icon="play"
                label={t('components.trackMenu.playNow')}
                onPress={() => {
                  void usePlayer.getState().playSongs([song], 0);
                  dismiss();
                }}
              />
              <Action
                icon="play-skip-forward"
                label={t('components.trackMenu.playNext')}
                onPress={() => {
                  void playNext([song]);
                  dismiss();
                }}
              />
              <Action
                icon="list"
                label={t('components.trackMenu.addToQueue')}
                onPress={() => {
                  void enqueue([song]);
                  dismiss();
                }}
              />
              {radio.available ? (
                <Action
                  icon="radio-outline"
                  label={t('components.trackMenu.startRadio')}
                  onPress={() => {
                    void radio.start([song.id], [song]);
                    dismiss();
                  }}
                />
              ) : null}
              <Action icon="add-circle-outline" label={t('components.trackMenu.addToPlaylist')} onPress={() => setPicker(true)} />
              {canHallOfFame ? (
                <Action
                  icon="trophy-outline"
                  label={t('components.trackMenu.addToHallOfFame')}
                  onPress={() => {
                    dismiss();
                    addToHallOfFame.mutate(song.id, {
                      onSuccess: () => useToast.getState().success(t('components.trackMenu.addedToHallOfFame')),
                      onError: (e) => useToast.getState().error(tError(e)),
                    });
                  }}
                />
              ) : null}
              {canOffline ? (
                downloaded ? (
                  <Action
                    icon="cloud-done-outline"
                    label={t('components.trackMenu.removeDownload')}
                    tone="danger"
                    onPress={() => {
                      void useDownloads.getState().remove(song.id);
                      dismiss();
                    }}
                  />
                ) : downloading ? (
                  <Action icon="cloud-download-outline" label={t('components.trackMenu.downloading')} onPress={() => {}} />
                ) : (
                  <Action
                    icon="cloud-download-outline"
                    label={t('components.trackMenu.download')}
                    onPress={() => {
                      void useDownloads.getState().download(song);
                      dismiss();
                    }}
                  />
                )
              ) : null}
              {canEditTags && !song.unresolved ? (
                <Action
                  icon="information-circle-outline"
                  label={editIds && editIds.length > 1 ? t('components.trackMenu.getInfoCount', { count: editIds.length }) : t('components.trackMenu.getInfo')}
                  onPress={() => {
                    const ids = editIds ?? [song.id];
                    dismiss();
                    openEditor(ids);
                  }}
                />
              ) : null}
              {onSelect ? (
                <Action
                  icon="checkbox-outline"
                  label={t('components.trackMenu.select')}
                  onPress={() => {
                    dismiss();
                    onSelect();
                  }}
                />
              ) : null}
              {/* An admin's "Get info" already covers the owner's rename. */}
              {onEdit && !canEditTags ? (
                <Action
                  icon="create-outline"
                  label={t('components.trackMenu.edit')}
                  onPress={() => {
                    const target = song;
                    dismiss();
                    onEdit(target);
                  }}
                />
              ) : null}
              {song.albumId ? (
                <Action
                  icon="disc-outline"
                  label={t('components.trackMenu.goToAlbum')}
                  onPress={() => {
                    dismiss();
                    router.push(`/album/${song.albumId}`);
                  }}
                />
              ) : null}
              {song.artistId ? (
                <Action
                  icon="person-outline"
                  label={t('components.trackMenu.goToArtist')}
                  onPress={() => {
                    dismiss();
                    router.push(`/artist/${song.artistId}`);
                  }}
                />
              ) : null}
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function PlaylistPicker({ song, onDone }: { song: Song; onDone: () => void }) {
  const t = useT();
  const { data: playlists } = usePlaylists();
  const addTo = useAddToPlaylist();
  const createPlaylist = useCreatePlaylist();
  const [newName, setNewName] = useState('');

  const add = (id: string) => {
    addTo.mutate(
      { id, songIds: [song.id] },
      { onSuccess: onDone, onError: (e) => useToast.getState().error(tError(e)) },
    );
  };

  const createAndAdd = () => {
    if (!newName.trim()) return;
    createPlaylist.mutate(
      { name: newName.trim(), songIds: [song.id] },
      { onSuccess: onDone, onError: (e) => useToast.getState().error(tError(e)) },
    );
  };

  return (
    <View className="px-5 pt-3">
      <Text className="pb-2 text-sm font-medium text-muted">{t('components.trackMenu.choosePlaylist')}</Text>
      <ScrollView className="max-h-64">
        {(playlists ?? []).map((p) => (
          <Pressable
            key={p.id}
            onPress={() => add(p.id)}
            className="flex-row items-center justify-between py-3 web:hover:brightness-hover active:opacity-60"
          >
            <Text className="text-base text-foreground">{autoPlaylistName(t, p.autoPlaylistKind, p.name)}</Text>
            <Text className="text-xs text-muted">{p.songCount ?? 0}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View className="mt-2 flex-row items-end gap-2">
        <View className="flex-1">
          <Field
            label={t('components.trackMenu.newPlaylist')}
            placeholder={t('components.trackMenu.namePlaceholder')}
            value={newName}
            onChangeText={setNewName}
            onSubmitEditing={createAndAdd}
          />
        </View>
        <Pressable
          onPress={createAndAdd}
          className="mb-0.5 rounded-xl bg-primary px-4 py-3 web:hover:brightness-hover active:opacity-80"
        >
          <Text className="font-semibold text-primary-foreground">{t('components.trackMenu.create')}</Text>
        </Pressable>
      </View>
    </View>
  );
}
