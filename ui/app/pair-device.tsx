import { useCallback, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { router, Stack, useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import createQr from 'qrcode-generator';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../src/auth/store';
import { buildPairingUrl, cleanServerUrl, isLoopbackUrl } from '../src/auth/pairing';
import { createPairingRotation, RotationState } from '../src/auth/pairingRotation';
import { AdminHeader, AdminScroll } from '../src/components/AdminUI';
import { BoldParam } from '../src/components/QrLoginIntro';
import { Button, Card, Field, Loading } from '../src/components/ui';
import { Ionicon } from '../src/components/Ionicon';
import { useToast } from '../src/stores/toast';
import { useColors } from '../src/theme/colors';
import { tError } from '../src/i18n';
import { useT } from '../src/i18n/store';
import { text } from '../src/theme/text';

const isVisible = () => (Platform.OS === 'web' ? document.visibilityState === 'visible' : AppState.currentState === 'active');

/** Calls onChange(visible) when the tab is hidden or shown, or the app leaves or returns. */
function watchVisibility(onChange: (visible: boolean) => void): () => void {
  if (Platform.OS === 'web') {
    const handler = () => onChange(isVisible());
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }
  const sub = AppState.addEventListener('change', () => onChange(isVisible()));
  return () => sub.remove();
}

/**
 * "Sign in a phone": shows a QR code that signs a phone in to this account.
 * The code rotates by itself while the screen is visible (see
 * pairingRotation.ts) and is removed once used, when hidden, or when the
 * server cannot be reached.
 */
export default function PairDevice() {
  const t = useT();
  const colors = useColors();
  const qc = useQueryClient();
  const client = useAuth((s) => s.client);
  const displayName = useAuth((s) => s.displayName);
  const [state, setState] = useState<RotationState>({ kind: 'loading' });
  const [address, setAddress] = useState(client?.serverUrl ?? '');
  const [editAddress, setEditAddress] = useState(false);
  const [signedOut, setSignedOut] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  const server = cleanServerUrl(address);
  const loopback = !!server && isLoopbackUrl(server);
  const usable = !!server && !loopback;
  // Once a phone signed in, the rotation stops until "Sign in another phone".
  const redeemed = state.kind === 'redeemed';
  const signedIn = !!client;

  useFocusEffect(
    useCallback(() => {
      if (!signedIn || !usable || redeemed) return undefined;
      // Read on each call: the client is replaced shortly after the app starts,
      // and restarting the rotation then would ask for a second code.
      const api = () => {
        const c = useAuth.getState().client;
        if (!c) throw new Error('signed out');
        return c;
      };
      const rotation = createPairingRotation(
        { create: async () => api().createPairing(), status: async (id) => api().getPairingStatus(id) },
        (next) => {
          setState(next);
          if (next.kind === 'redeemed') void qc.invalidateQueries({ queryKey: ['account', 'tokens'] });
        },
      );
      let visible = isVisible();
      rotation.setVisible(visible);
      const unwatch = watchVisibility((v) => {
        if (v !== visible) rotation.setVisible((visible = v));
      });
      return () => {
        unwatch();
        rotation.stop();
      };
    }, [signedIn, usable, redeemed, qc]),
  );

  const startOver = () => {
    setSignedOut(null);
    setState({ kind: 'loading' });
  };

  const signOut = async (deviceId: string, name: string) => {
    if (!client) return;
    setRevoking(true);
    try {
      await client.revokeToken(deviceId);
      setSignedOut(name);
      void qc.invalidateQueries({ queryKey: ['account', 'tokens'] });
    } catch (e) {
      useToast.getState().error(tError(e));
    } finally {
      setRevoking(false);
    }
  };

  const deviceName = state.kind === 'redeemed' ? state.deviceName || t('tools.devices.fallbackName') : '';
  const username = client?.username ?? '';
  const account = displayName && displayName !== username ? `${displayName} (@${username})` : username;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <AdminScroll header={<AdminHeader title={t('components.topbar.signInPhone')} subtitle={t('pairDevice.subtitle')} />}>
        <Card className="items-center gap-4">
          {state.kind === 'redeemed' ? (
            <View className="items-center gap-3 py-4">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-success/15">
                <Ionicon name={signedOut ? 'log-out-outline' : 'checkmark'} size={36} color={signedOut ? colors.muted : colors.success} />
              </View>
              <Text className={`${text.card} text-center`} testID="pair-result">
                {signedOut ? t('pairDevice.signedOut', { device: signedOut }) : t('pairDevice.signedIn', { device: deviceName })}
              </Text>
              {!signedOut ? (
                <Button
                  title={t('pairDevice.notYou')}
                  variant="danger"
                  size="sm"
                  icon="log-out-outline"
                  loading={revoking}
                  onPress={() => void signOut(state.deviceId, deviceName)}
                />
              ) : null}
              <View className="flex-row flex-wrap justify-center gap-2">
                <Button title={t('pairDevice.another')} variant="secondary" size="sm" onPress={startOver} />
                <Button title={t('pairDevice.done')} size="sm" onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings' as never))} />
              </View>
            </View>
          ) : (
            <>
              <Text className="text-center text-base text-foreground">
                <BoldParam i18nKey="pairDevice.instruction" param="button" value={t('auth.qr.scan')} />
              </Text>
              {!usable ? (
                <Text className="text-center text-sm text-danger" role="alert">
                  {loopback ? t('pairDevice.loopback', { address: server }) : t('pairDevice.badAddress')}
                </Text>
              ) : state.kind === 'showing' && server ? (
                <QrCode value={buildPairingUrl(server, state.pairing.username, state.pairing.code)} label={t('components.topbar.signInPhone')} />
              ) : state.kind === 'offline' ? (
                <View className="h-[280px] items-center justify-center gap-2 px-4">
                  <Ionicon name="cloud-offline-outline" size={32} color={colors.muted} />
                  <Text className="text-center text-sm text-muted" role="alert">{t('pairDevice.offline')}</Text>
                </View>
              ) : (
                <View className="h-[280px] justify-center">
                  <Loading />
                </View>
              )}
              <Text className="text-center text-sm text-muted">{t('pairDevice.account', { name: account })}</Text>
            </>
          )}
        </Card>

        {state.kind !== 'redeemed' ? (
          <Card className="gap-3">
            <Pressable
              onPress={() => setEditAddress((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: editAddress || !usable }}
              className="flex-row items-center justify-between web:hover:brightness-hover active:opacity-70"
            >
              <Text className="text-sm font-medium text-foreground">{t('pairDevice.cantConnect')}</Text>
              <Ionicon name={editAddress || !usable ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
            </Pressable>
            {editAddress || !usable ? (
              <>
                <Text className="text-xs text-muted">{t('pairDevice.cantConnectHint')}</Text>
                <Field
                  label={t('pairDevice.addressLabel')}
                  icon="globe-outline"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  inputMode="url"
                  value={address}
                  onChangeText={setAddress}
                />
              </>
            ) : null}
          </Card>
        ) : null}
      </AdminScroll>
    </>
  );
}

/** The QR code, always black on white with a quiet zone, whatever the theme. */
function QrCode({ value, label }: { value: string; label: string }) {
  const uri = useMemo(() => {
    const qr = createQr(0, 'M');
    qr.addData(value);
    qr.make();
    return qr.createDataURL(8, 32);
  }, [value]);
  return (
    <View testID="pairing-qr" style={{ backgroundColor: '#ffffff', padding: 8, borderRadius: 16 }}>
      <Image source={{ uri }} style={{ width: 264, height: 264 }} contentFit="contain" accessibilityLabel={label} />
    </View>
  );
}
