import { ScrollView, Text, View } from 'react-native';
import { Button } from './ui';
import { useT } from '../i18n/store';
import type { UploadState } from '../query/local';

/** A thin determinate bar (0..1). */
function Bar({ value }: { value: number }) {
  return (
    <View className="h-1.5 overflow-hidden rounded-full bg-border">
      <View className="h-full rounded-full bg-primary" style={{ width: `${Math.round(Math.min(1, value) * 100)}%` }} />
    </View>
  );
}

/**
 * Progress of a bulk upload: overall bar, the files in flight with their own
 * bar, then a summary (uploaded / already in the library / failed with the
 * server's reason) once the batch ends or is cancelled.
 */
export function UploadProgress({ state, onCancel, onDismiss }: { state: UploadState; onCancel: () => void; onDismiss: () => void }) {
  const t = useT();
  const inFlight = Object.values(state.active).reduce((n, a) => n + a.loaded, 0);
  const overall = state.bytesTotal ? (state.bytesDone + inFlight) / state.bytesTotal : 1;
  return (
    <View className="mt-3 gap-3 rounded-xl border border-border bg-surface-alt p-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-sm font-semibold text-foreground">
          {state.running
            ? t('media.local.progress', { done: state.done, total: state.total })
            : state.cancelled
              ? t('media.local.cancelled', { done: state.done, total: state.total })
              : t('media.local.finished')}
        </Text>
        {state.running ? (
          <Button size="sm" variant="secondary" title={t('media.local.cancel')} onPress={onCancel} />
        ) : (
          <Button size="sm" variant="secondary" title={t('media.local.close')} onPress={onDismiss} />
        )}
      </View>
      {state.running ? <Bar value={overall} /> : null}
      {Object.entries(state.active).map(([path, a]) => (
        <View key={path} className="gap-1">
          {/* The file name: on a phone the full path would be cut before it. */}
          <Text className="text-xs text-muted" numberOfLines={1}>
            {path.split('/').pop()}
          </Text>
          <Bar value={a.size ? a.loaded / a.size : 0} />
        </View>
      ))}
      <View className="flex-row flex-wrap gap-x-4 gap-y-1">
        <Text className="text-xs text-foreground">{t('media.local.uploaded', { count: state.uploaded })}</Text>
        <Text className="text-xs text-foreground">{t('media.local.duplicates', { count: state.duplicates })}</Text>
        <Text className={`text-xs ${state.failed.length ? 'text-danger' : 'text-foreground'}`}>
          {t('media.local.failed', { count: state.failed.length })}
        </Text>
        {state.skipped ? <Text className="text-xs text-muted">{t('media.local.skipped', { count: state.skipped })}</Text> : null}
      </View>
      {state.failed.length ? (
        <ScrollView style={{ maxHeight: 160 }}>
          {state.failed.map((f) => (
            <Text key={f.path} className="text-xs text-danger">
              {f.path} — {f.reason}
            </Text>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}
