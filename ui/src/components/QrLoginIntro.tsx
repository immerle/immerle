import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { AuthShell } from './AuthShell';
import { Button } from './ui';
import { heading } from '../utils/heading';
import { useT } from '../i18n/store';

/**
 * The phone's first sign-in screen: scan the QR code shown by a device that is
 * already signed in, with no form to fill. The password form is the fallback.
 * Step 2 names the avatar menu entry through its own translation key, so the
 * instruction and the menu cannot drift apart.
 */
export function QrLoginIntro({ onUsePassword }: { onUsePassword: () => void }) {
  const t = useT();
  const steps = [
    t('auth.qr.step1'),
    <BoldParam key="2" i18nKey="auth.qr.step2" param="menu" value={t('components.topbar.signInPhone')} />,
    t('auth.qr.step3'),
  ];

  return (
    <AuthShell
      footer={
        <View className="flex-row flex-wrap items-center justify-center gap-x-3 gap-y-2">
          <FooterLink label={t('auth.qr.usePassword')} onPress={onUsePassword} />
          <Text className="text-sm text-muted">·</Text>
          <FooterLink label={t('auth.login.setupLink')} onPress={() => router.push('/setup' as never)} />
        </View>
      }
    >
      <Text {...heading(2)} className="text-xl font-bold text-foreground">{t('auth.qr.title')}</Text>
      <View className="gap-3">
        {steps.map((step, i) => (
          <View key={i} className="flex-row gap-3">
            <View className="h-7 w-7 items-center justify-center rounded-full bg-primary/15">
              <Text className="text-sm font-bold text-primary">{i + 1}</Text>
            </View>
            <Text className="flex-1 pt-0.5 text-base text-foreground">{step}</Text>
          </View>
        ))}
      </View>
      <Button title={t('auth.qr.scan')} icon="qr-code-outline" size="lg" onPress={() => router.push('/scan' as never)} />
      <Text className="text-sm text-muted">{t('auth.qr.noDevice')}</Text>
    </AuthShell>
  );
}

const MARK = '\u0000';

/** A translated sentence, for use inside a Text, with its `{{param}}` value in bold whatever the language. */
export function BoldParam({ i18nKey, param, value }: { i18nKey: string; param: string; value: string }) {
  const t = useT();
  const [before, after = ''] = t(i18nKey, { [param]: MARK }).split(MARK);
  return (
    <>
      {before}
      <Text className="font-bold">{value}</Text>
      {after}
    </>
  );
}

function FooterLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="link" className="web:hover:brightness-hover active:opacity-60">
      <Text className="text-sm font-medium text-primary">{label}</Text>
    </Pressable>
  );
}
