import { Modal, Pressable, Text, View } from 'react-native';
import { useConfirm } from '../stores/confirm';
import { Button } from './ui';
import { useT } from '../i18n/store';
import { text } from '../theme/text';

/** Global confirmation dialog (web). Render once at the app root. */
export function ConfirmHost() {
  const t = useT();
  const request = useConfirm((s) => s.request);
  const settle = useConfirm((s) => s.settle);
  if (!request) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => settle(false)}>
      <Pressable
        className="flex-1 cursor-default items-center justify-center bg-black/60 p-6"
        onPress={() => settle(false)}
        tabIndex={-1}
      >
        <Pressable
          role="alertdialog"
          aria-label={request.title}
          tabIndex={-1}
          className="w-full max-w-sm cursor-default gap-2 rounded-xl border border-border bg-surface p-5"
          onPress={(e) => e.stopPropagation()}
        >
          <Text className={text.dialog}>{request.title}</Text>
          {request.message ? <Text className="text-sm text-muted">{request.message}</Text> : null}
          <View className="flex-row justify-end gap-2 pt-3">
            <Button title={t('components.confirm.cancel')} variant="secondary" size="sm" onPress={() => settle(false)} />
            <Button title={request.confirmLabel} variant="danger" size="sm" onPress={() => settle(true)} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
