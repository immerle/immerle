import { Pressable, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { usePlayer } from '../src/audio/store';
import { CoverArt } from '../src/components/CoverArt';
import { Button, IconButton, EmptyState } from '../src/components/ui';
import { useAutoDj } from '../src/query/sonic';
import { useColors } from '../src/theme/colors';
import { useT } from '../src/i18n/store';

/**
 * Reorderable play queue. Tap a row to jump to it; use the arrows to reorder
 * (works on web and native) and the minus button to remove. Edits flow straight
 * to the engine via the player store, so the active queue updates live.
 */
export default function Queue() {
  const t = useT();
  const colors = useColors();
  const songs = usePlayer((s) => s.songs);
  const index = usePlayer((s) => s.index);
  const skipTo = usePlayer((s) => s.skipTo);
  const move = usePlayer((s) => s.move);
  const removeAt = usePlayer((s) => s.removeAt);
  const clearUpcoming = usePlayer((s) => s.clearUpcoming);
  const autoDj = useAutoDj();

  if (songs.length === 0) {
    return <EmptyState icon="list" title={t('media.queue.empty')} subtitle={t('media.queue.emptySubtitle')} />;
  }

  return (
    <View className="flex-1 bg-background">
      <FlashList
        data={songs}
        keyExtractor={(s, i) => `${s.id}:${i}`}
        estimatedItemSize={64}
        extraData={index}
        ListHeaderComponent={
          songs.length - index > 1 ? (
            <View className="flex-row flex-wrap items-center justify-end gap-2 px-3 pb-1 pt-3">
              {autoDj.available && songs.length - index > 2 ? (
                <>
                  <Text className="flex-1 text-sm text-muted">{t('media.queue.autoDjHint')}</Text>
                  <Button title={t('media.queue.autoDj')} icon="pulse-outline" variant="secondary" size="sm" loading={autoDj.busy} onPress={() => void autoDj.reorderQueue()} />
                </>
              ) : null}
              <Button title={t('media.queue.clear')} variant="secondary" size="sm" onPress={() => void clearUpcoming()} />
            </View>
          ) : null
        }
        renderItem={({ item, index: i }) => {
          const active = i === index;
          return (
            <View className={`flex-row items-center gap-2 px-3 py-2 ${active ? 'bg-primary/10' : ''}`}>
              <Pressable onPress={() => skipTo(i)} className="flex-1 flex-row items-center gap-3 web:hover:brightness-hover active:opacity-70">
                <CoverArt coverArt={item.coverArt} size={44} rounded="rounded-md" />
                <View className="flex-1">
                  <Text numberOfLines={1} className={`text-base ${active ? 'font-semibold text-primary' : 'text-foreground'}`}>
                    {item.title}
                  </Text>
                  <Text numberOfLines={1} className="text-sm text-muted">
                    {item.artist}
                  </Text>
                </View>
              </Pressable>
              <IconButton name="chevron-up" size={20} color={colors.muted} disabled={i === 0} accessibilityLabel={t('media.queue.moveUp', { title: item.title })} onPress={() => move(i, i - 1)} />
              <IconButton name="chevron-down" size={20} color={colors.muted} disabled={i === songs.length - 1} accessibilityLabel={t('media.queue.moveDown', { title: item.title })} onPress={() => move(i, i + 1)} />
              <IconButton name="close" size={20} color={colors.muted} accessibilityLabel={t('media.queue.remove', { title: item.title })} onPress={() => removeAt(i)} />
            </View>
          );
        }}
        contentContainerStyle={{ paddingBottom: 24 }}
      />
    </View>
  );
}
