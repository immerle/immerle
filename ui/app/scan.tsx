import { useRef, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { QrScanner } from '../src/components/QrScanner';
import { PairConfirm } from '../src/components/PairConfirm';
import { parsePairingUrl, PairingLink } from '../src/auth/pairing';
import { useAuth } from '../src/auth/store';
import { useT } from '../src/i18n/store';

const backToLogin = () => (router.canGoBack() ? router.back() : router.replace('/login' as never));

/**
 * In-app QR scan: the camera until the first valid Immerle code, then the
 * confirmation screen. The code never leaves this screen's memory.
 */
export default function Scan() {
  const t = useT();
  const status = useAuth((s) => s.status);
  const [link, setLink] = useState<PairingLink | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // The camera keeps reporting the same code many times per second.
  const taken = useRef(false);
  const lastRefused = useRef('');

  if (status === 'authenticated') return <Redirect href={'/(tabs)' as never} />;

  if (link) {
    return (
      <PairConfirm
        link={link}
        onCancel={() => {
          taken.current = false;
          setLink(null);
          backToLogin();
        }}
      />
    );
  }

  const onScan = (data: string) => {
    if (taken.current) return;
    const parsed = parsePairingUrl(data);
    if (parsed) {
      taken.current = true;
      setLink(parsed);
    } else if (data !== lastRefused.current) {
      lastRefused.current = data;
      setMessage(t('auth.scan.notImmerle'));
    }
  };

  return (
    <QrScanner
      onScan={onScan}
      message={message}
      onCancel={backToLogin}
      onUsePassword={() => router.replace('/login?password=1' as never)}
    />
  );
}
