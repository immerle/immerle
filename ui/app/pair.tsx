import { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { AuthShell } from '../src/components/AuthShell';
import { PairConfirm } from '../src/components/PairConfirm';
import { Button, Loading } from '../src/components/ui';
import { useAuth } from '../src/auth/store';
import { buildAndroidIntentUrl, buildAppPairingUrl, checkPairing, PairingLink, parseParams } from '../src/auth/pairing';
import { heading } from '../src/utils/heading';
import { useT } from '../src/i18n/store';

const isWeb = Platform.OS === 'web';
const userAgent = isWeb && typeof navigator !== 'undefined' ? navigator.userAgent : '';
const isAndroidBrowser = /Android/i.test(userAgent);
const isIOSBrowser = /iPhone|iPad|iPod/i.test(userAgent);

/** Set by the inline script in +html.tsx, which takes the fragment out of the address bar. */
type PairingWindow = Window & { __immerlePairing?: string };

/**
 * Reads the link once. On the web the code comes from the address fragment of
 * `https://<server>/pair#user=…&code=…` and the server is always this page's
 * own origin, whatever else the link says. In the app it comes from the
 * `immerle://pair?server=…&user=…&code=…` route params.
 */
function readLink(params: Record<string, string | string[] | undefined>): PairingLink | null {
  if (isWeb) {
    const fragment = (window as PairingWindow).__immerlePairing ?? window.location.hash.replace(/^#/, '');
    const p = parseParams(fragment);
    return p ? checkPairing(window.location.origin, p.user, p.code) : null;
  }
  return checkPairing(params.server, params.user, params.code);
}

/**
 * Pairing link: opened by the phone's own camera app (web) or handed over to
 * the app (`immerle://pair`). Nothing happens without the confirmation screen,
 * and an existing session is never replaced.
 */
export default function Pair() {
  const t = useT();
  const params = useLocalSearchParams<{ server?: string; user?: string; code?: string }>();
  const status = useAuth((s) => s.status);
  const client = useAuth((s) => s.client);
  const [link] = useState(() => readLink(params));
  // A phone's browser first offers to hand the link over to the app.
  const [inBrowser, setInBrowser] = useState(!(isAndroidBrowser || isIOSBrowser));

  // The code stays in this screen's memory only.
  useEffect(
    () => () => {
      if (isWeb) delete (window as PairingWindow).__immerlePairing;
    },
    [],
  );

  const home = () => router.replace('/(tabs)' as never);
  const toLogin = () => router.replace('/login' as never);

  if (status === 'idle' || status === 'restoring') return <Loading />;

  if (status === 'authenticated') {
    // Just signed in with this very link, or already on that account: go in.
    if (client && link && client.username === link.username && client.serverUrl === link.serverUrl) {
      return <Redirect href={'/(tabs)' as never} />;
    }
    return (
      <AuthShell>
        <Text className="text-base text-foreground">{t('auth.pair.alreadySignedIn', { username: client?.username ?? '' })}</Text>
        <Button title={t('auth.pair.goHome')} onPress={home} />
      </AuthShell>
    );
  }

  if (!link) {
    return (
      <AuthShell>
        <Text className="text-base text-foreground">{t('auth.pair.invalidLink')}</Text>
        <Button title={t('navigation.login')} onPress={toLogin} />
      </AuthShell>
    );
  }

  if (!inBrowser) {
    const appUrl = isAndroidBrowser ? buildAndroidIntentUrl(link) : buildAppPairingUrl(link);
    return (
      <AuthShell>
        <Text {...heading(2)} className="text-xl font-bold text-foreground">{t('auth.pair.chooseTitle')}</Text>
        <Button
          title={t('auth.pair.openApp')}
          icon="phone-portrait-outline"
          onPress={() => {
            window.location.href = appUrl;
          }}
        />
        <Button title={t('auth.pair.continueBrowser')} variant="secondary" onPress={() => setInBrowser(true)} />
      </AuthShell>
    );
  }

  return <PairConfirm link={link} onCancel={toLogin} />;
}
