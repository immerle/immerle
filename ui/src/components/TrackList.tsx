import { useCallback } from 'react';
import { Platform } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Song } from '../api/subsonic/types';
import { useContentWidth } from '../theme/useContentWidth';
import { TrackRow } from './TrackRow';
import { usePlayer } from '../audio/store';
import { useTrackMenu } from './trackMenu';
import { anchorOf } from '../utils/menuAnchor';
import type { TrackSelection } from './TrackSelection';

/** Room for an album column beside the sidebar. */
export const COLUMNS_MIN_WIDTH = 1000;

interface TrackListProps {
  songs: Song[];
  showArtwork?: boolean;
  /** See TrackRow: the artist not to repeat on every row. */
  hideArtist?: string;
  /** Header rendered above the list (e.g. album hero). */
  header?: React.ReactElement;
  /** Footer (e.g. bottom padding for the mini-player). */
  footer?: React.ReactElement;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Shows each row's 1-based position as a colored rank badge to the left of
   * the cover (medal colors for 1-3) — used by the Hall of Fame list. */
  showRank?: boolean;
  /** When set, each row's menu offers an "Edit" action (used by the local library). */
  onEditTrack?: (song: Song) => void;
  /** Called instead of the normal play-from-here behavior when the tapped row
   * is unresolved (a federated-playlist track pending resolution — see
   * `Song.unresolved`). Required for lists that may contain such rows. */
  onPlayUnresolved?: (song: Song, index: number) => void;
  /** Playlist these songs belong to, if any — passed through to playSongs so an
   * unresolved track hit later in playback can resolve itself instead of just
   * skipping (see resolveAndPlayUnresolved in audio/store.ts). */
  playlistId?: string;
  /** Multi-selection for the admin tag editor (see useTrackSelection). */
  selection?: TrackSelection;
}

/**
 * Virtualized track list. Built on FlashList so libraries with tens of
 * thousands of songs scroll smoothly (only visible rows are mounted). Tapping a
 * row plays the entire list starting at that index; the active row is
 * highlighted from the player store.
 */
export function TrackList({
  songs,
  showArtwork = true,
  hideArtist,
  header,
  footer,
  refreshing,
  onRefresh,
  showRank = false,
  onEditTrack,
  onPlayUnresolved,
  playlistId,
  selection,
}: TrackListProps) {
  const playSongs = usePlayer((s) => s.playSongs);
  const current = usePlayer((s) => (s.index >= 0 ? s.songs[s.index]?.id : undefined));
  const openMenu = useTrackMenu((s) => s.open);

  // An album's own page needs no album column.
  const columns = useContentWidth() >= COLUMNS_MIN_WIDTH && Platform.OS === 'web' && showArtwork;

  const renderItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <TrackRow
        song={item}
        active={item.id === current}
        showArtwork={showArtwork}
        rank={showRank ? index + 1 : undefined}
        onPress={(e) => selection?.press(index, e) || (item.unresolved ? onPlayUnresolved?.(item, index) : playSongs(songs, index, playlistId))}
        columns={columns}
        hideArtist={hideArtist}
        selected={selection?.active ? selection.selected.has(item.id) : undefined}
        onMore={(e) =>
          openMenu(item, {
            onEdit: onEditTrack,
            anchor: anchorOf(e),
            onSelect: selection?.enabled && !selection.active ? () => selection.start(index) : undefined,
            editIds: selection?.editIds(item.id),
          })
        }
      />
    ),
    [songs, current, columns, showArtwork, hideArtist, showRank, playSongs, openMenu, onEditTrack, onPlayUnresolved, playlistId, selection],
  );

  return (
    <FlashList
      data={songs}
      keyExtractor={(item, i) => `${item.id}:${i}`}
      renderItem={renderItem}
      // Rows are only drawn again when this changes: it follows the active track.
      extraData={renderItem}
      estimatedItemSize={64}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      refreshing={refreshing}
      onRefresh={onRefresh}
      contentContainerStyle={{ paddingBottom: 8 }}
    />
  );
}
