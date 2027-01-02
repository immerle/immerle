import { useEffect } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { AuthShell } from './AuthShell';
import { Button, Loading } from './ui';
import { heading } from '../utils/heading';
import { useT } from '../i18n/store';

export interface QrScannerProps {
  /** Every QR code the camera reads; the caller decides what to keep. */
  onScan: (data: string) => void;
  /** Shown over the camera, e.g. "this is not an Immerle code". */
  message?: string | null;
  onCancel: () => void;
  onUsePassword: () => void;
}

/**
 * Full-screen QR scanner (native). The camera permission is asked when this
 * screen opens, which only happens after a tap on "Scan the QR code". The web
 * build gets `QrScanner.web.tsx` instead, so the camera code stays out of it.
 */
export function QrScanner({ onScan, message, onCancel, onUsePassword }: QrScannerProps) {
  const t = useT();
  const [permission, requestPermission] = useCameraPermissions();
  const status = permission?.status;

  // Ask once, on arrival. After a refusal the user decides (button below).
  useEffect(() => {
    if (status === 'undetermined') void requestPermission();
  }, [status, requestPermission]);

  if (!permission || status === 'undetermined') return <Loading />;

  if (!permission.granted) {
    return (
      <AuthShell>
        <Text {...heading(2)} className="text-xl font-bold text-foreground">{t('auth.scan.permissionTitle')}</Text>
        <Text className="text-base text-muted">{t('auth.scan.permissionText')}</Text>
        {permission.canAskAgain ? (
          <Button title={t('auth.scan.allow')} icon="camera-outline" onPress={() => void requestPermission()} />
        ) : (
          <Button title={t('auth.scan.openSettings')} icon="settings-outline" onPress={() => void Linking.openSettings()} />
        )}
        <Button title={t('auth.qr.usePassword')} variant="secondary" onPress={onUsePassword} />
        <Button title={t('auth.scan.cancel')} variant="ghost" onPress={onCancel} />
      </AuthShell>
    );
  }

  return (
    <View className="flex-1 bg-black">
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => onScan(data)}
      />
      <View className="flex-1 items-center justify-center gap-6 p-6" pointerEvents="box-none">
        <View className="h-64 w-64 rounded-3xl border-4 border-white/80" />
        <Text className="max-w-[300px] text-center text-base font-semibold text-white">{t('auth.scan.hint')}</Text>
        {message ? (
          <View className="rounded-xl bg-black/70 px-4 py-3" accessibilityLiveRegion="polite" role="alert">
            <Text className="text-center text-sm text-white">{message}</Text>
          </View>
        ) : null}
      </View>
      <View className="items-center pb-12">
        <Pressable onPress={onCancel} accessibilityRole="button" className="rounded-full border border-white/80 px-6 py-3 active:opacity-60">
          <Text className="text-base font-bold text-white">{t('auth.scan.cancel')}</Text>
        </Pressable>
      </View>
    </View>
  );
}
