import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import DraggableFlatList from 'react-native-draggable-flatlist';
import { usePlayer } from '../audio/store';
import { Song } from '../api/subsonic/types';
import { useAutoDj } from '../query/sonic';
import { useT } from '../i18n/store';
import { useColors } from '../theme/colors';
import { HAS_MOUSE } from '../utils/pointer';
import { queueKeys } from '../utils/queueKeys';
import { CoverArt } from './CoverArt';
import { DragHandle } from './DragHandle';
import { Ionicon } from './Ionicon';
import { PlayingBars } from './PlayingBars';
import { Button, EmptyState, IconButton } from './ui';

const ROW_HEIGHT = 60;

interface Entry {
  key: string;
  song: Song;
}

/**
 * The play queue, opened on the current track. Tap a row to jump to it, drag
 * its handle (or use the arrow keys on it) to reorder. Edits go straight to the
 * engine through the player store, so playback follows live.
 */
export function QueueList() {
  const t = useT();
  const songs = usePlayer((s) => s.songs);
  const index = usePlayer((s) => s.index);
  const move = usePlayer((s) => s.move);
  const clearUpcoming = usePlayer((s) => s.clearUpcoming);
  const autoDj = useAutoDj();
  const entries = useMemo<Entry[]>(() => {
    const keys = queueKeys(songs.map((s) => s.id));
    return songs.map((song, i) => ({ key: keys[i], song }));
  }, [songs]);

  if (songs.length === 0) {
    return <EmptyState icon="list" title={t('media.queue.empty')} subtitle={t('media.queue.emptySubtitle')} />;
  }

  const upcoming = songs.length - index - 1;
  return (
    <View className="flex-1">
      {upcoming > 0 ? (
        <View className="flex-row flex-wrap items-center gap-2 px-4 pb-2">
          {autoDj.available && upcoming > 1 ? (
            <Button title={t('media.queue.autoDj')} icon="pulse-outline" variant="secondary" size="sm" loading={autoDj.busy} onPress={() => void autoDj.reorderQueue()} />
          ) : null}
          <Button title={t('media.queue.clear')} variant="secondary" size="sm" onPress={() => void clearUpcoming()} />
        </View>
      ) : null}
      <DraggableFlatList<Entry>
        containerStyle={{ flex: 1 }}
        data={entries}
        extraData={index}
        keyExtractor={(e) => e.key}
        getItemLayout={(_, i) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * i, index: i })}
        // One row of what came before stays in sight.
        initialScrollIndex={Math.max(0, index - 1)}
        onDragEnd={({ from, to }) => {
          if (from !== to) void move(from, to);
        }}
        renderItem={({ item, getIndex, drag, isActive }) => (
          <QueueRow song={item.song} index={getIndex() ?? 0} current={getIndex() === index} count={songs.length} drag={drag} dragging={isActive} />
        )}
        contentContainerStyle={{ paddingBottom: 24 }}
      />
    </View>
  );
}

function QueueRow({ song, index, current, count, drag, dragging }: { song: Song; index: number; current: boolean; count: number; drag: () => void; dragging: boolean }) {
  const t = useT();
  const colors = useColors();
  const skipTo = usePlayer((s) => s.skipTo);
  const move = usePlayer((s) => s.move);
  const removeAt = usePlayer((s) => s.removeAt);
  const moveBy = (delta: 1 | -1) => {
    const to = index + delta;
    if (to >= 0 && to < count) void move(index, to);
  };
  return (
    <View
      className={`group flex-row items-center gap-1 pl-4 pr-2 web:hover:bg-surface-alt ${dragging ? 'bg-surface-alt' : 'bg-transparent'}`}
      style={{ height: ROW_HEIGHT }}
    >
      <Pressable
        accessibilityRole="button"
        aria-current={current || undefined}
        onPress={() => skipTo(index)}
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
      >
        <View className="overflow-hidden rounded-md">
          <CoverArt coverArt={song.coverArt} url={song.coverUrl} size={44} rounded="rounded-md" />
          {current || HAS_MOUSE ? (
            <View className={`absolute inset-0 items-center justify-center bg-black/60 ${current ? '' : 'opacity-0 group-hover:opacity-100'}`}>
              {current ? <PlayingBars color="#ffffff" /> : <Ionicon name="play" size={18} color="#ffffff" />}
            </View>
          ) : null}
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className={`text-sm ${current ? 'font-semibold text-primary' : 'text-foreground'}`}>
            {song.title}
          </Text>
          <Text numberOfLines={1} className="text-xs text-muted">
            {song.artist}
          </Text>
        </View>
      </Pressable>
      <View className={HAS_MOUSE ? 'opacity-0 focus-within:opacity-100 group-hover:opacity-100' : ''}>
        <IconButton name="close" size={18} color={colors.muted} accessibilityLabel={t('media.queue.remove', { title: song.title })} onPress={() => removeAt(index)} />
      </View>
      <DragHandle drag={drag} disabled={dragging} onMove={moveBy} accessibilityLabel={t('media.queue.move', { title: song.title })} />
    </View>
  );
}
