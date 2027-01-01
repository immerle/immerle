import { createImmerleApi, CapabilitiesResponse } from '../immerleApi';
import { Capabilities } from './types';

/**
 * Conservative defaults assumed when an instance does NOT expose the Immerle
 * capabilities endpoint — i.e. a plain Subsonic/OpenSubsonic server. Only the
 * standard Subsonic surface is enabled, so the UI degrades gracefully to a
 * pure music client.
 */
export const SUBSONIC_ONLY_CAPABILITIES: Capabilities = {
  version: 'subsonic-compatible',
  apiRevision: 0,
  features: {
    immerleAuth: false,
    onDemandCatalog: false,
    dynamicProviders: false,
    runtimeSettings: false,
    cleanup: false,
    federation: false,
    jam: false,
    collaborativePlaylists: false,
    publicPlaylists: false,
    playlistImport: false,
    social: false,
    libraryAdmin: false,
    adminExtended: false,
    offlineDownloads: false,
    smartPlaylists: false,
    internetRadio: false,
    wrapped: false,
    hallOfFame: false,
    concertDiscovery: false,
    bandcampImport: false,
    lastFm: false,
    sonicAnalysis: false,
    sonicRadio: false,
    sonicAutoplay: false,
    sonicMoods: false,
    sonicAutoDj: false,
    sonicDuplicates: false,
    devicePairing: false,
  },
  toggles: {},
};

/** The admin-togglable capability keys — see `Capabilities.toggles`. */
const TOGGLEABLE = ['smartPlaylists', 'internetRadio', 'wrapped', 'offlineDownloads', 'hallOfFame', 'concertDiscovery', 'lastFm', 'sonicAnalysis', 'sonicRadio', 'sonicAutoplay', 'sonicMoods', 'sonicAutoDj', 'sonicDuplicates'] as const;

/**
 * Probe an instance for Immerle capabilities via the generated client
 * (`GET <server>/capabilities`). Returns the conservative Subsonic-only set on
 * any failure (network error, 404, malformed body) so the app always has a
 * usable capability map. This is what makes the client "capability-aware":
 * features are masked unless explicitly advertised.
 */
export async function probeCapabilities(
  serverUrl: string,
  signal?: AbortSignal,
): Promise<Capabilities> {
  try {
    const api = createImmerleApi(serverUrl);
    const { data, error } = await api.GET('/capabilities', { signal });
    if (error || !data) return SUBSONIC_ONLY_CAPABILITIES;
    return adaptCapabilities(data);
  } catch {
    return SUBSONIC_ONLY_CAPABILITIES;
  }
}

/**
 * Adapt the server's capability map (`{ [feature]: { version, ... } }`) to the
 * app's boolean feature flags. A feature is "supported" whenever the server
 * advertises its key at all — that's `features`, and it stays true even while
 * an admin has switched a togglable feature off (the admin toggle UI relies on
 * this to stay visible so it can be switched back on). The live on/off state
 * of the handful of admin-togglable features (see `TOGGLEABLE`) is captured
 * separately in `toggles`, from their nested `enabled` value.
 */
export function adaptCapabilities(payload: CapabilitiesResponse): Capabilities {
  const caps = payload.capabilities;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(caps, key);

  const toggles: Capabilities['toggles'] = {};
  for (const key of TOGGLEABLE) {
    if (has(key)) toggles[key] = caps[key]?.enabled === true;
  }

  return {
    version: payload.protocolVersion ?? SUBSONIC_ONLY_CAPABILITIES.version,
    apiRevision: 1,
    features: {
      // The server advertises native device auth (JWT) via the `devices` cap.
      immerleAuth: has('devices'),
      onDemandCatalog: has('onDemandCatalog'),
      dynamicProviders: has('dynamicProviders'),
      runtimeSettings: has('runtimeSettings'),
      cleanup: has('cleanup'),
      federation: has('federation'),
      jam: has('jam'),
      collaborativePlaylists: has('collaborativePlaylists'),
      publicPlaylists: has('publicPlaylists'),
      playlistImport: has('playlistImport'),
      social: has('activityFeed') || has('shares'),
      libraryAdmin: has('libraryAdmin'),
      adminExtended: has('admin') || has('adminExtended'),
      offlineDownloads: has('offlineDownloads'),
      smartPlaylists: has('smartPlaylists'),
      internetRadio: has('internetRadio'),
      wrapped: has('wrapped'),
      hallOfFame: has('hallOfFame'),
      concertDiscovery: has('concertDiscovery'),
      bandcampImport: has('bandcampImport'),
      lastFm: has('lastFm'),
      sonicAnalysis: has('sonicAnalysis'),
      sonicRadio: has('sonicRadio'),
      sonicAutoplay: has('sonicAutoplay'),
      sonicMoods: has('sonicMoods'),
      sonicAutoDj: has('sonicAutoDj'),
      sonicDuplicates: has('sonicDuplicates'),
      devicePairing: has('devicePairing'),
    },
    toggles,
  };
}
