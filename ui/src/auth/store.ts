import { Platform } from 'react-native';
import { create } from 'zustand';
import { t, tError } from '../i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeServerUrl } from '../utils/serverUrl';
import { createAuthedImmerleApi, createImmerleApi } from '../api/immerleApi';
import { ImmerleClient } from '../api/immerle/client';
import { probeCapabilities, SUBSONIC_ONLY_CAPABILITIES } from '../api/immerle/capabilities';
import { Capabilities, ImmerleSession } from '../api/immerle/types';
import {
  deleteSecureItem,
  getSecureItem,
  setSecureItem,
  STORAGE_KEYS,
} from './secureStore';

export type AuthStatus = 'idle' | 'restoring' | 'authenticated' | 'unauthenticated';

/** Persisted native credentials: a personal API token (no password is stored). */
interface StoredAuth {
  serverUrl: string;
  username: string;
  /** The personal API token (gsk_…) used as the Bearer credential. */
  apiToken: string;
  /** Its id, so logout can revoke it server-side. */
  tokenId: string;
}

/**
 * Friendly device label for the "cast to device" picker, e.g. "iPhone/iPad",
 * "Chrome (Mac)". Language-neutral on purpose — it's a generated name, not UI copy.
 */
function deviceLabel(): string {
  if (Platform.OS === 'ios') return 'iPhone/iPad';
  if (Platform.OS === 'android') return 'Android';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Web';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} (${os})` : browser;
}

interface AuthState {
  status: AuthStatus;
  client: ImmerleClient | null;
  /** Reactive display name of the current user (falls back to the username). */
  displayName: string | null;
  error: string | null;
  /** Restore a persisted session at app start. Idempotent. */
  restore: () => Promise<void>;
  /** Update the cached display name (after a self-service account edit). */
  setDisplayName: (name: string | null) => void;
  /** Log in to an instance and persist a personal API token securely. */
  login: (input: {
    serverUrl: string;
    username: string;
    password: string;
  }) => Promise<void>;
  /**
   * Sign in with a QR login code (see `pairing.ts`). `username` is the account
   * the code claimed to be for, as shown to the user before they confirmed.
   * Rejects with an Error whose message is an `errors.*` key. Never replaces an
   * existing session.
   */
  pair: (input: { serverUrl: string; username: string; code: string }) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

/**
 * Native login: trade the password for a device JWT (POST /auth/sessions), then
 * mint a long-lived personal API token (POST /tokens). Only the token is
 * persisted — the password never is, and no re-mint is needed on restore.
 */
async function nativeLogin(serverUrl: string, username: string, password: string): Promise<StoredAuth> {
  const pub = createImmerleApi(serverUrl);
  const label = deviceLabel();
  const login = await pub.POST('/auth/sessions', { body: { username, password, device: label } });
  if (login.error || !login.data?.token) {
    throw new Error(login.response.status === 401 ? 'invalid_credentials' : (login.error?.error?.message ?? 'server_unreachable'));
  }
  const authed = createAuthedImmerleApi(serverUrl, login.data.token);
  const tok = await authed.POST('/tokens', { body: { name: label, device: true } });
  if (tok.error || !tok.data?.token) {
    throw new Error(tok.error?.error?.message ?? 'could not create an access token');
  }
  return { serverUrl, username, apiToken: tok.data.token, tokenId: tok.data.id ?? '' };
}

/**
 * QR login: trade a one-time code for this install's own device token. If the
 * server says the code belongs to another account than the one the user
 * confirmed, the new token is revoked and the sign-in refused.
 */
async function pairLogin(serverUrl: string, expectedUsername: string, code: string): Promise<StoredAuth> {
  let res;
  try {
    res = await createImmerleApi(serverUrl).POST('/auth/pairings/redeem', { body: { code, device: deviceLabel() } });
  } catch {
    throw new Error('server_unreachable');
  }
  if (!res.data?.token) {
    throw new Error(res.response.status === 401 ? 'invalid_pairing_code' : 'server_unreachable');
  }
  const { token, id, username } = res.data;
  if (username !== expectedUsername) {
    await createAuthedImmerleApi(serverUrl, token)
      .DELETE('/tokens/{id}', { params: { path: { id } } })
      .catch(() => undefined);
    throw new Error('pairing_account_mismatch');
  }
  return { serverUrl, username, apiToken: token, tokenId: id };
}

/**
 * Build a fully-wired client from stored native credentials: probe capabilities
 * and fetch the account record (for the display name and admin role). Every
 * request the client layer makes is already bounded by a default timeout (see
 * `immerleApi.ts`), so an unreachable server still resolves this within a few
 * seconds instead of hanging.
 */
async function buildClient(stored: StoredAuth): Promise<ImmerleClient> {
  const capabilities = await probeCapabilities(stored.serverUrl);
  const session = sessionOf(stored);
  const client = new ImmerleClient(stored.serverUrl, stored.username, capabilities, session);
  try {
    const me = await client.getAccount();
    client.setDisplayName(me.displayName);
    client.setSession({ ...session, isAdmin: Boolean(me.isAdmin) });
  } catch {
    /* keep defaults (display name falls back to the username) */
  }
  return client;
}

function sessionOf(stored: StoredAuth): ImmerleSession {
  return {
    token: stored.apiToken,
    userId: '',
    username: stored.username,
    isAdmin: false,
    deviceId: stored.tokenId || undefined,
  };
}

const CAPABILITIES_CACHE_KEY = 'immerle.capabilities.v1';

/** Last capabilities a probe actually confirmed (not the conservative
 * fallback) -- lets a restore render fully-featured immediately instead of
 * waiting on the network, while the real set is reconfirmed in the background. */
async function loadCachedCapabilities(): Promise<Capabilities | null> {
  try {
    const raw = await AsyncStorage.getItem(CAPABILITIES_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Capabilities) : null;
  } catch {
    return null;
  }
}

function cacheCapabilities(capabilities: Capabilities): void {
  // Never cache the conservative fallback itself: it means the probe failed
  // (or timed out), not that the server is actually Subsonic-only, so caching
  // it would degrade next boot's optimistic render after a merely transient
  // outage. probeCapabilities returns this exact reference on any failure.
  if (capabilities === SUBSONIC_ONLY_CAPABILITIES) return;
  void AsyncStorage.setItem(CAPABILITIES_CACHE_KEY, JSON.stringify(capabilities));
}

/**
 * Reconciles the optimistic client set by `restore()` with the real server in
 * the background, then swaps in the refreshed client -- but only if this
 * session is still the active one (a logout/re-login mid-flight must win).
 * Silent no-op on failure/timeout: the app just keeps running on its
 * cached/conservative defaults.
 */
async function reconcileInBackground(stored: StoredAuth): Promise<void> {
  const client = await buildClient(stored);
  cacheCapabilities(client.capabilities);
  if (useAuth.getState().status === 'authenticated' && useAuth.getState().client?.serverUrl === stored.serverUrl) {
    useAuth.setState({ client, displayName: client.displayName });
  }
}

/** Shared end of every sign-in: build the client, save the token, enter the app. */
async function finishSignIn(stored: StoredAuth): Promise<void> {
  const client = await buildClient(stored);
  await setSecureItem(STORAGE_KEYS.credentials, JSON.stringify(stored));
  useAuth.setState({ status: 'authenticated', client, displayName: client.displayName, error: null });
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'idle',
  client: null,
  displayName: null,
  error: null,

  clearError: () => set({ error: null }),

  setDisplayName: (name) => {
    get().client?.setDisplayName(name ?? undefined);
    set({ displayName: name });
  },

  restore: async () => {
    if (get().status === 'authenticated' || get().status === 'restoring') return;
    set({ status: 'restoring', error: null });
    try {
      const raw = await getSecureItem(STORAGE_KEYS.credentials);
      const stored = raw ? (JSON.parse(raw) as Partial<StoredAuth>) : null;
      // No token (or a legacy Subsonic credential blob): require a fresh login.
      if (!stored?.apiToken || !stored.serverUrl || !stored.username) {
        if (raw) await deleteSecureItem(STORAGE_KEYS.credentials);
        set({ status: 'unauthenticated', client: null });
        return;
      }
      const creds = stored as StoredAuth;
      // Boot immediately from the last confirmed capabilities (or the
      // conservative default) -- never block the launch screen on a network
      // round-trip. The real capabilities/display name are reconfirmed in the
      // background once the server actually answers (see reconcileInBackground).
      const cached = await loadCachedCapabilities();
      const client = new ImmerleClient(creds.serverUrl, creds.username, cached ?? SUBSONIC_ONLY_CAPABILITIES, sessionOf(creds));
      set({ status: 'authenticated', client, displayName: client.displayName });
      void reconcileInBackground(creds);
    } catch {
      await deleteSecureItem(STORAGE_KEYS.credentials);
      await deleteSecureItem(STORAGE_KEYS.session);
      set({ status: 'unauthenticated', client: null });
    }
  },

  login: async ({ serverUrl, username, password }) => {
    set({ error: null });
    const normalized = normalizeServerUrl(serverUrl);
    let stored: StoredAuth;
    try {
      stored = await nativeLogin(normalized, username, password);
    } catch (e) {
      set({
        status: 'unauthenticated',
        // fetch rejects with a TypeError when the server cannot be reached.
        error: e instanceof Error ? tError(e instanceof TypeError ? new Error('server_unreachable') : e) : t('errors.login_failed'),
      });
      throw e;
    }
    await finishSignIn(stored);
  },

  pair: async ({ serverUrl, username, code }) => {
    if (get().status === 'authenticated') throw new Error('already_signed_in');
    await finishSignIn(await pairLogin(normalizeServerUrl(serverUrl), username, code));
  },

  logout: async () => {
    // Best-effort server-side revocation of the stored token.
    try {
      const raw = await getSecureItem(STORAGE_KEYS.credentials);
      const stored = raw ? (JSON.parse(raw) as Partial<StoredAuth>) : null;
      if (stored?.tokenId) await get().client?.revokeToken(stored.tokenId).catch(() => undefined);
    } catch {
      /* ignore */
    }
    await deleteSecureItem(STORAGE_KEYS.credentials);
    await deleteSecureItem(STORAGE_KEYS.session);
    set({ status: 'unauthenticated', client: null, displayName: null, error: null });
  },
}));
