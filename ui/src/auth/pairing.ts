/**
 * QR login links. A signed-in device shows
 * `https://<server>/pair#user=<username>&code=<code>` as a QR code: the code sits
 * in the fragment so it never reaches server or proxy logs. The `/pair` web
 * page hands it to the app as `immerle://pair?server=…&user=…&code=…`.
 *
 * Parsing is strict on purpose: whatever a QR code or a link says is shown to
 * the user for confirmation, so only a plain http(s) server address, a sane
 * account name and a well-formed code get through.
 */

export interface PairingLink {
  /** Server address, without a trailing slash. */
  serverUrl: string;
  username: string;
  code: string;
}

/** 32 random bytes, base64url without padding (see internal/core/pairing.go). */
const CODE_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_LINK_LEN = 2048;
const MAX_USERNAME_LEN = 128;
// Control and invisible formatting characters, which could hide or reorder text.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
// scheme://host[:port][/path], with no user info, query or fragment. A
// backslash or an "@" in the authority is how parsers get tricked into another
// host, so both are refused.
const SERVER_RE = /^(https?):\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:\d{1,5})?(\/[^?#\s\\@]*)?$/i;

/** The server address if it is a plain http(s) URL, normalized; else null. */
export function cleanServerUrl(value: string): string | null {
  const trimmed = value.trim();
  const m = SERVER_RE.exec(trimmed);
  if (!m || UNSAFE_CHARS.test(trimmed)) return null;
  const path = (m[4] ?? '').replace(/\/+$/, '');
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${m[3] ?? ''}${path}`;
}

/** Checks each part of a pairing link; null when any of them is unsafe. */
export function checkPairing(server: unknown, user: unknown, code: unknown): PairingLink | null {
  if (typeof server !== 'string' || typeof user !== 'string' || typeof code !== 'string') return null;
  const serverUrl = cleanServerUrl(server);
  if (!serverUrl || !CODE_RE.test(code)) return null;
  if (!user || user.length > MAX_USERNAME_LEN || user.trim() !== user || UNSAFE_CHARS.test(user)) return null;
  return { serverUrl, username: user, code };
}

/** The `https://<server>/pair#…` link shown as a QR code. */
export function buildPairingUrl(serverUrl: string, username: string, code: string): string {
  return `${serverUrl.replace(/\/+$/, '')}/pair#user=${encodeURIComponent(username)}&code=${encodeURIComponent(code)}`;
}

/** The `immerle://pair?…` link that opens the app. */
export function buildAppPairingUrl(link: PairingLink): string {
  return `immerle://pair?${appQuery(link)}`;
}

/**
 * Android link to the app: the browser only hands it to the package
 * `com.immerle.app`, never to another app claiming the `immerle://` scheme.
 */
export function buildAndroidIntentUrl(link: PairingLink): string {
  return `intent://pair?${appQuery(link)}#Intent;scheme=immerle;package=com.immerle.app;end`;
}

function appQuery({ serverUrl, username, code }: PairingLink): string {
  return `server=${encodeURIComponent(serverUrl)}&user=${encodeURIComponent(username)}&code=${encodeURIComponent(code)}`;
}

/** Reads `key=value&…`, refusing a repeated key or broken escaping. */
export function parseParams(query: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    try {
      const key = decodeURIComponent(part.slice(0, eq));
      if (Object.prototype.hasOwnProperty.call(out, key)) return null;
      out[key] = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  return out;
}

/** Parses a scanned QR code or a link, in either form; null if it is not one. */
export function parsePairingUrl(input: string): PairingLink | null {
  if (typeof input !== 'string' || input.length > MAX_LINK_LEN) return null;
  const text = input.trim();
  const app = /^immerle:\/\/\/?pair\?([^#]*)$/i.exec(text);
  if (app) {
    const p = parseParams(app[1]);
    return p ? checkPairing(p.server, p.user, p.code) : null;
  }
  const web = /^(https?:\/\/[^#]*?)\/pair\/?#(.*)$/i.exec(text);
  if (web) {
    const p = parseParams(web[2]);
    return p ? checkPairing(web[1], p.user, p.code) : null;
  }
  return null;
}

function hostOf(serverUrl: string): string {
  return serverUrl.replace(/^https?:\/\//i, '').split(/[/]/)[0].replace(/:\d+$/, '').toLowerCase();
}

/** True for an address that only reaches this very machine. */
export function isLoopbackUrl(serverUrl: string): boolean {
  const host = hostOf(serverUrl);
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]' || host === '0.0.0.0' || host === '[::]';
}

/** True for a host on the local network (private ranges, .local, bare names). */
function isLocalHost(host: string): boolean {
  if (isLoopbackUrl(`http://${host}`)) return true;
  if (/^(10|127)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^\[(f[cd]|fe[89ab])[0-9a-f]*:/.test(host)) return true;
  if (/\.(local|lan|home\.arpa|internal)$/.test(host)) return true;
  // A bare name ("nas") only resolves on the local network.
  return /^[a-z0-9-]+$/.test(host);
}

/** True when the connection to this server is unencrypted and leaves the local network. */
export function isInsecureRemote(serverUrl: string): boolean {
  return /^http:\/\//i.test(serverUrl) && !isLocalHost(hostOf(serverUrl));
}
