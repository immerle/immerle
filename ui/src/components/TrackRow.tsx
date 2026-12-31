import { memo } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Song } from '../api/subsonic/types';
import { CommentQuote } from './CommentQuote';
import { CoverArt } from './CoverArt';
import { Ionicon } from './Ionicon';
import { PlayingBars } from './PlayingBars';
import { TextLink } from './LinkPressable';
import { IconButton } from './ui';
import { SelectBox } from './TrackSelection';
import { useDownloads } from '../offline/store';
import { HAS_MOUSE } from '../utils/pointer';
import { formatDuration } from '../utils/format';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';

// Medal color per rank (1/2/3); ranks below 3 fall back to the muted theme color.
const RANK_COLOR: Record<number, string> = { 1: '#f2c94c', 2: '#c0c0c0', 3: '#cd7f32' };

/** Right click opens the row's menu instead of the browser's. */
export function contextMenu(onMore?: (event?: unknown) => void): object | null {
  if (Platform.OS !== 'web' || !onMore) return null;
  return {
    onContextMenu: (e: Event) => {
      e.preventDefault();
      onMore(e);
    },
  };
}

interface TrackRowProps {
  song: Song;
  /** Highlight when this row is the active track. */
  active?: boolean;
  showArtwork?: boolean;
  /** Track number override (defaults to song.track). */
  number?: number;
  /** 1-based rank shown as a colored badge to the left of the cover (used by
   * Hall of Fame) — independent of showArtwork/number, so both can render. */
  rank?: number;
  /** Prefixed to the artist subtitle (e.g. "Song" in a mixed-type search result list). */
  typeLabel?: string;
  /** Receives the event, for Ctrl/Shift-click selection. */
  onPress: (event?: unknown) => void;
  /** Set while the list has a selection: shows a checkbox, checked or not. */
  selected?: boolean;
  /** Receives the event, to place the menu (see anchorOf). */
  onMore?: (event?: unknown) => void;
  /** An album page already names its artist: a track repeats it only when it differs. */
  hideArtist?: string;
  /** Desktop lists: an album column, and names that link to their page. */
  columns?: boolean;
}

/**
 * A single track row. Memoized because these render in long virtualized lists;
 * the parent passes stable callbacks so re-renders stay cheap during scroll.
 */
export const TrackRow = memo(function TrackRow({
  song,
  active,
  showArtwork = true,
  number,
  rank,
  typeLabel,
  onPress,
  onMore,
  hideArtist,
  columns,
  selected,
}: TrackRowProps) {
  const colors = useColors();
  const t = useT();
  const downloaded = useDownloads((s) => !song.unresolved && !!s.entries[song.id]);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMore ? () => onMore() : undefined}
      {...contextMenu(onMore)}
      className={`group min-h-[52px] flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt ${selected ? 'bg-primary/10' : ''}`}
    >
      {selected !== undefined ? <SelectBox checked={selected} /> : null}
      {rank ? (
        <View className="w-6 items-center">
          <Text className="text-sm font-bold" style={{ color: RANK_COLOR[rank] ?? colors.muted }}>
            {rank}
          </Text>
        </View>
      ) : null}
      {showArtwork ? (
        <View className="overflow-hidden rounded-md">
          <CoverArt coverArt={song.coverArt} size={48} rounded="rounded-md" />
          {active || HAS_MOUSE ? (
            <View className={`absolute inset-0 items-center justify-center bg-black/60 ${active ? '' : 'opacity-0 group-hover:opacity-100'}`}>
              {active ? <PlayingBars color="#ffffff" /> : <Ionicon name="play" size={20} color="#ffffff" />}
            </View>
          ) : null}
        </View>
      ) : (
        <View className="w-7 items-center">
          {active ? (
            <PlayingBars color={colors.primary} />
          ) : (
            <>
              <Text className={`text-sm text-muted ${HAS_MOUSE ? 'group-hover:opacity-0' : ''}`} style={{ fontVariant: ['tabular-nums'] }}>
                {number ?? song.track ?? '•'}
              </Text>
              {HAS_MOUSE ? (
                <View className="absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100">
                  <Ionicon name="play" size={16} color={colors.foreground} />
                </View>
              ) : null}
            </>
          )}
        </View>
      )}
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className={`text-base ${active ? 'font-semibold text-primary' : 'text-foreground'}`}
        >
          {song.title}
        </Text>
        {hideArtist && hideArtist === song.artist ? null : (
          <Text numberOfLines={1} className="text-sm text-muted">
            {typeLabel ? `${typeLabel} · ` : ''}
            <TextLink href={columns && song.artistId ? `/artist/${song.artistId}` : undefined}>
              {song.artist || t('components.trackRow.unknownArtist')}
            </TextLink>
          </Text>
        )}
        {song.comment ? <CommentQuote comment={song.comment} className="text-xs italic text-muted" /> : null}
      </View>
      {columns ? (
        <View className="flex-1 items-start">
          <TextLink numberOfLines={1} className="text-sm text-muted" href={song.albumId ? `/album/${song.albumId}` : undefined}>
            {song.album ?? ''}
          </TextLink>
        </View>
      ) : null}
      {song.unresolved ? (
        <Ionicon name="help-circle-outline" size={15} color={colors.muted} />
      ) : downloaded ? (
        <Ionicon name="cloud-done" size={15} color={colors.muted} />
      ) : null}
      <Text className="text-xs text-muted" style={{ fontVariant: ['tabular-nums'] }}>{song.unresolved ? '' : formatDuration(song.duration)}</Text>
      {onMore ? (
        <View className={HAS_MOUSE ? 'opacity-0 focus-within:opacity-100 group-hover:opacity-100' : ''}>
          <IconButton
            name="ellipsis-horizontal"
            size={20}
            color={colors.muted}
            onPress={onMore}
            accessibilityLabel={t('components.trackRow.moreOptions')}
          />
        </View>
      ) : null}
    </Pressable>
  );
});
