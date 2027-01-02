import { Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useDevices, useTokenMutations } from '../src/query/account';
import { useAuth } from '../src/auth/store';
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, Loading } from '../src/components/ui';
import { AdminHeader, AdminScroll } from '../src/components/AdminUI';
import { Ionicon } from '../src/components/Ionicon';
import { APITokenView } from '../src/api/immerleApi';
import { useColors } from '../src/theme/colors';
import { useT } from '../src/i18n/store';
import { confirm } from '../src/utils/confirm';
import { text } from '../src/theme/text';

/**
 * App-login sessions (`isDevice` tokens from GET /tokens, see useDevices), with
 * server-computed `connected` status. Distinct from personal/CLI tokens (API tokens screen).
 */
export default function Devices() {
  const t = useT();
  const q = useDevices();
  const { revoke } = useTokenMutations();
  const canPair = useAuth((s) => s.client?.has('devicePairing') ?? false);

  const confirmRevoke = (id: string, label: string) =>
    confirm({
      title: t('tools.devices.revokeConfirmTitle'),
      message: label,
      confirmLabel: t('tools.devices.revoke'),
      onConfirm: () => revoke.mutate(id),
    });

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <AdminScroll
        header={<AdminHeader title={t('tools.devices.title')} subtitle={t('tools.devices.subtitle')} />}
      >
        {canPair ? (
          <View className="flex-row">
            <Button title={t('components.topbar.signInPhone')} icon="qr-code-outline" size="sm" onPress={() => router.push('/pair-device' as never)} />
          </View>
        ) : null}
        {q.isLoading ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState message={t('tools.devices.loadError')} onRetry={q.refetch} />
        ) : !q.data?.length ? (
          <EmptyState icon="phone-portrait-outline" title={t('tools.devices.emptyTitle')} subtitle={t('tools.devices.emptySubtitle')} />
        ) : (
          q.data.map((d) => (
            <DeviceRow
              key={d.id}
              device={d}
              onRevoke={() => confirmRevoke(d.id!, d.name || t('tools.devices.fallbackName'))}
            />
          ))
        )}
      </AdminScroll>
    </>
  );
}

function DeviceRow({ device, onRevoke }: { device: APITokenView; onRevoke: () => void }) {
  const t = useT();
  const colors = useColors();
  const fmt = (d?: string) => (d ? new Date(d).toLocaleString() : t('tools.devices.neverSeen'));

  return (
    <Card className="gap-2">
      <View className="flex-row items-center gap-2">
        <Ionicon name="hardware-chip-outline" size={18} color={colors.primary} />
        <Text className={`flex-1 ${text.card}`}>{device.name || t('tools.devices.fallbackName')}</Text>
        <Badge label={device.connected ? t('tools.devices.online') : t('tools.devices.offline')} tone={device.connected ? 'success' : 'default'} />
        <IconButton name="trash-outline" size={20} color={colors.danger} onPress={onRevoke} accessibilityLabel={t('tools.devices.revoke')} />
      </View>
      <Text numberOfLines={1} className="text-xs text-muted">
        {t('tools.devices.lastSeen', { date: fmt(device.lastUsedAt) })}
      </Text>
    </Card>
  );
}
