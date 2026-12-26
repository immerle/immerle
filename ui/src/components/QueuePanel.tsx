import { Text, useWindowDimensions, View } from 'react-native';
import { useT } from '../i18n/store';
import { useUI } from '../stores/ui';
import { useColors } from '../theme/colors';
import { QUEUE_DOCK_MIN_WIDTH, QUEUE_PANEL_WIDTH } from '../theme/layout';
import { heading } from '../utils/heading';
import { QueueList } from './QueueList';
import { IconButton } from './ui';

/** The play queue beside the content on wide screens; above it when there is no room to share. */
export function QueuePanel() {
  const t = useT();
  const colors = useColors();
  const close = useUI((s) => s.toggleQueue);
  const docked = useWindowDimensions().width >= QUEUE_DOCK_MIN_WIDTH;
  return (
    <View
      role="complementary"
      aria-label={t('media.player.queue')}
      className={`border-l border-border bg-surface ${docked ? '' : 'absolute bottom-0 right-0 top-0 z-20 shadow-2xl'}`}
      style={{ width: QUEUE_PANEL_WIDTH }}
    >
      <View className="flex-row items-center justify-between px-4 pb-3 pt-4">
        <Text {...heading(2)} className="text-base font-bold text-foreground">
          {t('media.player.queue')}
        </Text>
        <IconButton name="close" size={20} color={colors.muted} onPress={close} accessibilityLabel={t('a11y.close')} />
      </View>
      <QueueList />
    </View>
  );
}
