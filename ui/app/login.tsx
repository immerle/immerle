import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../src/auth/store';
import { safeReturnTo } from '../src/auth/routeGuard';
import { useSelfServer } from '../src/api/selfServer';
import { Button, Field } from '../src/components/ui';
import { AuthShell } from '../src/components/AuthShell';
import { QrLoginIntro } from '../src/components/QrLoginIntro';
import { Ionicon } from '../src/components/Ionicon';
import { useColors } from '../src/theme/colors';
import { useT } from '../src/i18n/store';

/**
 * Subsonic / Immerle login. Verifies the credentials against the live
 * instance (ping) before persisting them to secure storage, then enters the
 * app. The raw password never leaves this screen — only the derived salted
 * token is stored.
 *
 * On a phone the first screen is QR login (`QrLoginIntro`), and this form the
 * fallback. A browser or the desktop app has nothing to scan with, so it keeps
 * the form.
 */
export default function Login() {
  const t = useT();
  const colors = useColors();
  const login = useAuth((s) => s.login);
  const error = useAuth((s) => s.error);
  const status = useAuth((s) => s.status);
  // ?password=1 opens the form directly (e.g. from the scanner when the camera is refused).
  const { returnTo, password: passwordParam } = useLocalSearchParams<{ returnTo?: string | string[]; password?: string }>();
  const destination = safeReturnTo(returnTo);

  // Pre-fill with the origin when this app is served by its own Immerle binary.
  const selfUrl = useSelfServer((s) => s.url);
  const [serverUrl, setServerUrl] = useState(() => useSelfServer.getState().url ?? '');
  // Self-probe resolves async, after landing on /login; fill in without clobbering user input.
  useEffect(() => {
    if (selfUrl) setServerUrl((cur) => cur || selfUrl);
  }, [selfUrl]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [withPassword, setWithPassword] = useState(Platform.OS === 'web' || passwordParam === '1');

  // Already signed in: don't let an authenticated user land back on login.
  if (status === 'authenticated') return <Redirect href={destination as never} />;
  if (!withPassword) return <QrLoginIntro onUsePassword={() => setWithPassword(true)} />;

  const canSubmit = !!(serverUrl.trim() && username.trim() && password.length > 0);

  const onSubmit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await login({ serverUrl, username, password });
      router.replace(destination as never);
    } catch {
      // Error surfaced via the auth store.
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      subtitle={t('auth.login.subtitle')}
      footer={
        <>
          {Platform.OS !== 'web' ? (
            <Pressable onPress={() => setWithPassword(false)} accessibilityRole="link" className="web:hover:brightness-hover active:opacity-60">
              <Text className="text-sm font-medium text-primary">{t('auth.qr.title')}</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => router.push('/setup' as never)} className="web:hover:brightness-hover active:opacity-60">
            <Text className="text-sm font-medium text-primary">{t('auth.login.setupLink')}</Text>
          </Pressable>
          <Text className="max-w-[320px] text-center text-xs text-muted">
            {t('auth.login.compatNote')}
          </Text>
        </>
      }
    >
      <Field
        label={t('auth.login.serverLabel')}
        icon="globe-outline"
        placeholder={t('examples.serverUrl')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        inputMode="url"
        value={serverUrl}
        onChangeText={setServerUrl}
      />
      <Field
        label={t('auth.login.usernameLabel')}
        icon="person-outline"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        value={username}
        onChangeText={setUsername}
      />
      <Field
        label={t('auth.login.passwordLabel')}
        icon="lock-closed-outline"
        secureTextEntry={!reveal}
        autoComplete="current-password"
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={onSubmit}
        trailing={
          <Pressable
            onPress={() => setReveal((r) => !r)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={reveal ? t('auth.passwordHide') : t('auth.passwordShow')}
          >
            <Ionicon name={reveal ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </Pressable>
        }
      />

      {error ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-danger/10 p-3" accessibilityLiveRegion="polite" role="alert">
          <Ionicon name="alert-circle" size={18} color={colors.danger} />
          <Text className="flex-1 text-sm text-danger">{error}</Text>
        </View>
      ) : null}

      <Button title={t('auth.login.submit')} icon="log-in-outline" loading={busy} disabled={!canSubmit} onPress={onSubmit} />
    </AuthShell>
  );
}
