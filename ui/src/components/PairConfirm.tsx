import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { AuthShell } from './AuthShell';
import { Button } from './ui';
import { useAuth } from '../auth/store';
import { isInsecureRemote, PairingLink } from '../auth/pairing';
import { heading } from '../utils/heading';
import { tError } from '../i18n';
import { useT } from '../i18n/store';

// After these the code cannot work any more: only Cancel is left.
const FINAL_ERRORS = new Set(['invalid_pairing_code', 'pairing_account_mismatch', 'already_signed_in']);

/**
 * "Sign in to Immerle?" — every scanned QR code and every pairing link ends
 * here, so nothing signs the phone in to an account or a server the user has
 * not seen: the full server address and the account are shown, and only the
 * Sign in tap uses the code up. Shared by `app/scan.tsx` and `app/pair.tsx`.
 */
export function PairConfirm({ link, onCancel }: { link: PairingLink; onCancel: () => void }) {
  const t = useT();
  const pair = useAuth((s) => s.pair);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const insecure = isInsecureRemote(link.serverUrl);
  const final = !!error && FINAL_ERRORS.has(error.message);

  const onSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await pair(link);
      router.replace('/(tabs)' as never);
    } catch (e) {
      setError(e instanceof Error ? e : new Error('server_unreachable'));
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <Text {...heading(2)} className="text-xl font-bold text-foreground">{t('auth.pair.confirmTitle')}</Text>
      <View className="gap-1">
        <Text className="text-sm font-medium text-muted">{t('auth.pair.server')}</Text>
        <Text selectable className="text-base text-foreground" testID="pair-server">{link.serverUrl}</Text>
      </View>
      <View className="gap-1">
        <Text className="text-sm font-medium text-muted">{t('auth.pair.account')}</Text>
        <Text selectable className="text-base font-bold text-foreground" testID="pair-account">{link.username}</Text>
      </View>
      {insecure ? <Notice tone="warn" text={t('auth.pair.insecure')} /> : null}
      {error ? <Notice tone="error" text={tError(error)} /> : null}
      {!final ? <Button title={t('auth.pair.signIn')} icon="log-in-outline" loading={busy} onPress={onSignIn} /> : null}
      <Button title={t('auth.pair.cancel')} variant={final ? 'secondary' : 'ghost'} disabled={busy} onPress={onCancel} />
    </AuthShell>
  );
}

function Notice({ tone, text }: { tone: 'warn' | 'error'; text: string }) {
  return (
    <View className={`rounded-xl p-3 ${tone === 'warn' ? 'bg-accent/10' : 'bg-danger/10'}`} accessibilityLiveRegion="polite" role="alert">
      <Text className={`text-sm ${tone === 'warn' ? 'text-foreground' : 'text-danger'}`}>{text}</Text>
    </View>
  );
}
