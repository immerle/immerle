import { useState } from 'react';
import { usePlayer } from '../audio/store';
import { useAuth } from '../auth/store';
import { Song } from '../api/subsonic/types';
import { useToast } from '../stores/toast';
import { t } from '../i18n';
import { qk } from './keys';
import { queryClient } from './queryClient';

export type PlayableKind = 'album' | 'playlist';

/** Whether the queue comes from this album or playlist. */
export function isQueueFrom(
  kind: PlayableKind,
  id: string,
  { songs, index, playlistId }: { songs: Pick<Song, 'albumId'>[]; index: number; playlistId: string | null },
): boolean {
  if (index < 0 || index >= songs.length) return false;
  return kind === 'playlist' ? playlistId === id : !playlistId && songs[index].albumId === id;
}

/**
 * Plays an album or a playlist from its cover, without opening it. Once its
 * music is in the player, pauses and resumes it instead.
 */
export function usePlayFrom(kind: PlayableKind, id: string) {
  const active = usePlayer((s) => isQueueFrom(kind, id, s));
  const playing = usePlayer((s) => s.status === 'playing') && active;
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    const player = usePlayer.getState();
    if (active) return void player.toggle();
    const client = useAuth.getState().client;
    if (!client || busy) return;
    setBusy(true);
    try {
      if (kind === 'album') {
        const album = await queryClient.fetchQuery({ queryKey: qk.album(id), queryFn: () => client.getAlbum(id) });
        if (album.song?.length) await player.playSongs(album.song, 0);
      } else {
        const playlist = await queryClient.fetchQuery({ queryKey: qk.playlist(id), queryFn: () => client.getPlaylist(id) });
        if (playlist.entry?.length) await player.playSongs(playlist.entry, 0, id);
      }
    } catch {
      useToast.getState().warning(t('components.player.startError'));
    } finally {
      setBusy(false);
    }
  };

  return { active, playing, busy, toggle };
}
