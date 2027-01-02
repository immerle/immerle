import createClient, { type Client } from 'openapi-fetch';
import type { paths, components } from './generated/schema';
import { normalizeServerUrl } from '../utils/serverUrl';

/**
 * Typed client for the Immerle REST API, generated from the server's OpenAPI
 * document (`src/api/generated/schema.ts`, regenerated via `npm run gen:api`).
 * Paths and payloads are fully type-checked against the spec.
 *
 * The REST API is mounted under `/api/v1`; authenticated endpoints require a
 * Bearer token (a device JWT or a personal API token).
 */
export type ImmerleApi = Client<paths>;

/** API base path appended to the normalized server URL. */
const API_BASE = '/api/v1';

function baseUrl(serverUrl: string): string {
  return normalizeServerUrl(serverUrl) + API_BASE;
}

// A browser's fetch fails fast (ECONNREFUSED/DNS error) against an
// unreachable server; native's networking stack can leave the same request
// hanging indefinitely instead. Every request gets bounded here so a dead
// server always settles to an error within a few seconds -- letting
// TanStack Query (and anything else awaiting a client call) reach its
// offline/error fallback instead of spinning forever.
const REQUEST_TIMEOUT_MS = 3000;

/** For the few calls whose work grows with the request, like a bulk tag edit. */
export const LONG_REQUEST_TIMEOUT_MS = 5 * 60_000;

/** Bounds `request` with `timeoutMs`, still honoring whatever
 * signal the caller already attached (e.g. TanStack Query's cancel-on-unmount).
 * Exported for `ImmerleClient`'s own raw-fetch helpers (uploads excepted --
 * those legitimately need more than a few seconds). */
export async function fetchWithTimeout(request: Request, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const callerSignal = request.signal;
  const forwardAbort = () => controller.abort(callerSignal.reason);
  if (callerSignal.aborted) controller.abort(callerSignal.reason);
  else callerSignal.addEventListener('abort', forwardAbort, { once: true });

  try {
    return await globalThis.fetch(new Request(request, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', forwardAbort);
  }
}

export function createImmerleApi(serverUrl: string): ImmerleApi {
  return createClient<paths>({ baseUrl: baseUrl(serverUrl), fetch: (request) => fetchWithTimeout(request) });
}

/** An authenticated REST client: sends `Authorization: Bearer <token>` on every request. */
export function createAuthedImmerleApi(serverUrl: string, token: string): ImmerleApi {
  const api = createImmerleApi(serverUrl);
  api.use({
    onRequest({ request }) {
      request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
  });
  return api;
}

// Re-export the generated DTOs that callers consume, under friendly names.
export type SetupStatus =
  paths['/setup']['get']['responses']['200']['content']['application/json'];
export type SetupInitRequest = components['schemas']['immerle.setupInitRequest'];
export type SetupInitResponse = components['schemas']['immerle.setupAdminView'];
export type FieldErrorDTO = components['schemas']['immerle.fieldError'];
export type ApiError = components['schemas']['immerle.apiError'];
/** The `{error:{code,message,params}}` envelope returned on every non-2xx. */
export type ErrorResponse = components['schemas']['immerle.errorResponse'];
export type CapabilitiesResponse =
  paths['/capabilities']['get']['responses']['200']['content']['application/json'];

// Catalog browse DTOs (the native shapes that replace the Subsonic ones).
export type ArtistView = components['schemas']['immerle.artistView'];
export type AlbumView = components['schemas']['immerle.albumView'];
export type SongView = components['schemas']['immerle.songView'];
export type AdminTrackView = components['schemas']['immerle.adminTrackView'];
export type SmartPlaylistView = components['schemas']['immerle.smartPlaylistView'];
export type GenreView = components['schemas']['immerle.genreView'];
export type FavoritesView = components['schemas']['immerle.favoritesView'];
export type SearchView = components['schemas']['immerle.searchView'];
export type PlaylistView = components['schemas']['immerle.playlistView'];
export type HallOfFameView = components['schemas']['immerle.hallOfFameView'];
export type NowPlayingView = components['schemas']['immerle.nowPlayingView'];
export type AdminUserView = components['schemas']['immerle.adminUserView'];
export type StationView = components['schemas']['immerle.stationView'];
export type RadioStationList = components['schemas']['immerle.stationListView'];
export type RadioPage = components['schemas']['immerle.radioPageView'];
/** The countries of the radio catalogue, by code. */
export type RadioCountries = components['schemas']['immerle.radioCountriesView']['countries'];
export type PlayQueueView = components['schemas']['immerle.playQueueView'];

// Session creation (device login).
export type LoginResponse = components['schemas']['immerle.loginView'];
export type AccountView = components['schemas']['immerle.accountView'];

// Social / Jam DTOs.
export type ActivityEventView = components['schemas']['immerle.activityEventView'];
export type JamSession = components['schemas']['models.JamSession'];
export type JamParticipant = components['schemas']['models.JamParticipant'];
export type JamInvite = components['schemas']['models.JamInvite'];
/** A Jam session plus its participants (REST responses and the SSE "state" event). */
export type JamResult = components['schemas']['immerle.jamView'];

// API tokens (personal access tokens). Device-flagged ones (isDevice) back
// the "Connected devices" screen — see APITokenRepo.ListDeviceSessions.
export type APITokenView = components['schemas']['immerle.apiTokenView'];
export type CreateTokenResponse = components['schemas']['immerle.createdTokenView'];

// QR login: a one-time code shown by a signed-in device, its status, and the
// device token a phone gets for it.
export type PairingView = components['schemas']['immerle.pairingView'];
export type PairingStatusView = components['schemas']['immerle.pairingStatusView'];

// Public playlists (discovery + opt-in subscription).
export type PublicPlaylistView = components['schemas']['immerle.publicPlaylistView'];

// User profile (identity + recent activity + public playlists + Hall of Fame top 3).
export type ProfileResponse = components['schemas']['immerle.profileView'];
export type ProfilePlaylistView = components['schemas']['immerle.profilePlaylistView'];
export type ProfileHallOfFameView = components['schemas']['immerle.profileHallOfFameView'];
export type ProfileStatsView = components['schemas']['immerle.profileStatsView'];

// Member directory (GET /users): every user's public identity, to browse to a profile.
export type UserSummaryView = components['schemas']['immerle.userSummaryView'];

// Playlist imports from external platforms.
export type PlaylistImport = components['schemas']['models.Import'];
export type PlaylistImportItem = components['schemas']['models.ImportItem'];
export type ImportSource = components['schemas']['immerle.importSourceView'];

// Per-account UI theme.
export type ThemeSettings = components['schemas']['models.ThemeSettings'];

// Last.fm scrobbling: the caller's connection, and the admin config state.
export type LastFmStatus = components['schemas']['immerle.lastFmStatusView'];
export type LastFmAdminStatus = components['schemas']['immerle.lastFmAdminView'];

// Admin-managed dynamic providers.
export type ProviderView = components['schemas']['immerle.providerView'];

// Federation hub instances (discovery search + subscriptions).
export type InstanceSummary = components['schemas']['immerle.instanceView'];

// Library scan state.
export type ScanProgress = components['schemas']['immerle.scanStatusView'];

// Runtime settings + downloads cleanup (admin).
/** The (redacted) runtime settings as read from the server. */
export type RuntimeSettings = components['schemas']['models.RuntimeSettings'];
/** A partial settings update: only the fields PATCH /admin/settings writes. */
export type RuntimeSettingsPatch = components['schemas']['immerle.settingsPatchRequest'];
/** Runtime settings plus the pending-restart status returned by the server. */
export type SettingsResult = components['schemas']['immerle.settingsView'];
export type SonicStatusView = components['schemas']['immerle.sonicStatusView'];
export type SongSonicView = components['schemas']['immerle.songSonicView'];
