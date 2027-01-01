import { Text } from 'react-native';
import { AuthShell } from './AuthShell';
import { Button } from './ui';
import type { QrScannerProps } from './QrScanner';
import { useT } from '../i18n/store';

/**
 * Web stub of the QR scanner: a browser or the desktop app has nothing to scan
 * with (and a phone's browser uses the system camera and `/pair` instead). It
 * keeps expo-camera out of the web bundle, like `UploadDropzone`.
 */
export function QrScanner({ onCancel, onUsePassword }: QrScannerProps) {
  const t = useT();
  return (
    <AuthShell>
      <Text className="text-base text-foreground">{t('auth.scan.unavailable')}</Text>
      <Button title={t('auth.qr.usePassword')} onPress={onUsePassword} />
      <Button title={t('auth.scan.cancel')} variant="ghost" onPress={onCancel} />
    </AuthShell>
  );
}
