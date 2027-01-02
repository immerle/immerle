import {
  Artist,
  Genre,
  Album,
  AlbumWithSongs,
  ArtistWithAlbums,
  NowPlayingEntry,
  PlaybackTarget,
  Playlist,
  PlaylistWithSongs,
  PlayQueueCommand,
  PlayQueueSnapshot,
  Song,
  SubsonicUser,
} from '../subsonic/types';
import {
  SearchHit,
  Starred,
  toAlbum,
  toAlbumWithSongs,
  toArtistWithAlbums,
  toHallOfFame,
  toNowPlaying,
  toPlaylist,
  toPlaylistWithSongs,
  toPlayQueueSnapshot,
  toSearchResult,
  toSong,
  toStarred,
  toSubsonicUser,
  toArtist,
  toGenre,
} from './catalog';
import {
  ActivityEventView,
  APITokenView,
  ApiError,
  AccountView,
  ErrorResponse,
  SmartPlaylistView,
  SongView,
  AdminTrackView,
  createAuthedImmerleApi,
  CreateTokenResponse,
  fetchWithTimeout,
  LONG_REQUEST_TIMEOUT_MS,
  RadioCountries,
  RadioPage,
  RadioStationList,
  ImmerleApi,
  JamInvite,
  JamResult,
  PlaylistImport,
  PlaylistImportItem,
  ImportSource,
  ProfileHallOfFameView,
  ProfilePlaylistView,
  ProfileResponse,
  ProviderView,
  PublicPlaylistView,
  RuntimeSettingsPatch,
  SettingsResult,
  SonicStatusView,
  ListIndexView,
  SongSonicView,
  ThemeSettings,
  UserSummaryView,
} from '../immerleApi';
import {
  AdminTrack,
  BandcampCollectionItem,
  BandcampJob,
  BandcampStatus,
  CapabilityFeature,
  Capabilities,
  Concert,
  ConcertsAdminStatus,
  HallOfFame,
  ImmerleApiError,
  ImmerleSession,
  InstanceSummary,
  LastFmAdminStatus,
  LastFmStatus,
  LibraryStats,
  Provider,
  ProviderLog,
  ScanProgress,
  RadioImport,
  RadioSearch,
  RadioStation,
  SmartPlaylist,
  SmartRules,
  TagsReadOnlyReason,
  TrackEdit,
  Wrapped,
} from './types';
import { Lyrics } from '../../lyrics/lyrics';
import { i18n } from '../../i18n';

/**
 * Build an {@link ImmerleApiError} from an openapi-fetch error body, preferring
 * the server's `code`/`params` (for i18n) and falling back to a local code.
 */
function apiErr(error: ErrorResponse | undefined, fallbackCode: string, response?: Response): ImmerleApiError {
  const e = error?.error;
  return new ImmerleApiError(response?.status ?? 0, e?.message ?? fallbackCode, e?.code ?? fallbackCode, e?.params);
}

export type AlbumSortKey = 'name' | 'artist' | 'year' | 'created' | 'songCount' | 'duration' | 'playCount';
export type SongSortKey = 'title' | 'artist' | 'album' | 'duration' | 'year' | 'genre' | 'track' | 'created' | 'playCount';

type RadioStationBody = { name: string; streamUrl: string; homepageUrl?: string; coverUrl?: string };

/** Maps the caller's account view into the domain type. */
function toAccount(v: AccountView): Account {
  return {
    username: v.username,
    displayName: v.displayName,
    email: v.email,
    isAdmin: v.isAdmin,
    language: v.language as AccountLanguage,
    listenBrainzToken: v.listenBrainzToken,
  };
}

/** Maps a generated smart-playlist view into the domain type (the spec marks every field optional). */
function toSmartPlaylist(v: SmartPlaylistView): SmartPlaylist {
  const r = v.rules;
  return {
    id: v.id ?? '',
    name: v.name ?? '',
    rules: {
      match: r?.match ?? 'all',
      conditions: (r?.conditions ?? []).map((c) => ({ field: c.field ?? '', op: c.op ?? '', value: c.value ?? '' })),
      sort: r?.sort ?? '',
      order: r?.order ?? 'desc',
      limit: r?.limit ?? 0,
    },
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

/** Maps a profile's embedded Hall-of-Fame-top-3 DTO, `undefined` when the
 * user's Hall of Fame is empty (the field is omitted server-side). */
function toProfileHallOfFame(dto?: ProfileHallOfFameView): { top: Song[]; total: number } | undefined {
  if (!dto) return undefined;
  return { top: dto.top.map(toSong), total: dto.total };
}

/** Maps a provider view into the domain {@link Provider}. */
function toProvider(v: ProviderView): Provider {
  return {
    name: v.name,
    kind: v.kind,
    endpoint: v.endpoint,
    config: v.config,
    enabled: v.enabled,
    active: v.active,
    builtin: v.builtin,
    deletable: v.deletable,
    sortOrder: v.sortOrder,
    version: v.version,
    capabilities: v.capabilities,
  };
}

/**
 * The client for the Immerle REST API (mounted under `/api/v1`). Every call is
 * authenticated with the session's Bearer token — a personal API token minted at
 * login. Optional features are guarded by {@link has} so the UI can hide what the
 * instance does not advertise.
 */
/** Design spec for a generated playlist cover (mirrors the Go coverSpec). */
export interface PlaylistCoverSpec {
  color: string; // background hex
  color2?: string; // gradient end hex (omit for solid)
  angle?: number; // gradient angle, degrees
  text?: string; // may contain \n
  textColor?: string;
  fontSize?: number; // fraction of the square (~0.12)
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
}

// ponytail: UI kill switch for smart playlists, independent of server capabilities/admin toggle. Flip to true to bring it back.
const SMART_PLAYLISTS_UI_ENABLED = false;

export class ImmerleClient {
  /** Admin status derived from the Subsonic user's adminRole (set post-construction). */
  private adminFlag = false;
  /** Free-text display name (set post-construction); falls back to the username. */
  private displayNameValue?: string;
  private _api?: ImmerleApi;
  private _apiToken?: string;

  constructor(
    private readonly serverUrlValue: string,
    private readonly usernameValue: string,
    public readonly capabilities: Capabilities,
    private session: ImmerleSession | null = null,
  ) {}

  /** Authenticated, typed REST client (rebuilt when the session token changes). */
  private get api(): ImmerleApi {
    const token = this.session?.token ?? '';
    if (!this._api || this._apiToken !== token) {
      this._api = createAuthedImmerleApi(this.serverUrl, token);
      this._apiToken = token;
    }
    return this._api;
  }

  get serverUrl(): string {
    return this.serverUrlValue;
  }

  get username(): string {
    return this.usernameValue;
  }

  /** Name to show in the UI: the display name if set, else the username. */
  get displayName(): string {
    return this.displayNameValue?.trim() || this.username;
  }

  setDisplayName(name?: string) {
    this.displayNameValue = name;
  }

  /** True when the connected account is an admin (native session or Subsonic role). */
  get isAdmin(): boolean {
    return this.session?.isAdmin ?? this.adminFlag;
  }

  setAdmin(isAdmin: boolean) {
    this.adminFlag = isAdmin;
  }

  setSession(session: ImmerleSession | null) {
    this.session = session;
  }

  getSession(): ImmerleSession | null {
    return this.session;
  }

  /**
   * Capability gate: does this server build support the feature at all? True
   * regardless of whether an admin has since switched it off — use this for
   * the admin toggle UI itself, which must stay visible to be switched back
   * on. For an entry point (sidebar row, tab, screen) that should disappear
   * the moment the feature is turned off, use `isFeatureEnabled` instead.
   */
  has(feature: CapabilityFeature): boolean {
    return this.capabilities.features[feature];
  }

  /**
   * Whether a feature is currently usable: supported by this server build AND
   * (for the handful of admin-togglable features) not switched off. Use this
   * to gate an entry point into the feature.
   */
  isFeatureEnabled(feature: CapabilityFeature): boolean {
    if (feature === 'smartPlaylists' && !SMART_PLAYLISTS_UI_ENABLED) return false;
    return this.capabilities.toggles[feature] ?? this.capabilities.features[feature];
  }

  // --- Low-level Immerle REST helper ------------------------------------

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const clean = path.replace(/^\/+/, '');
    const url = `${this.serverUrl}/api/v1/${clean}`;

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.session?.token) headers.Authorization = `Bearer ${this.session.token}`;

    const res = await fetchWithTimeout(
      new Request(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      }),
    );
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      let code: string | undefined;
      let params: Record<string, unknown> | undefined;
      try {
        const j = (await res.json()) as { error?: ApiError };
        code = j.error?.code;
        params = j.error?.params;
        message = j.error?.message ?? code ?? message;
      } catch {
        /* ignore non-JSON error bodies */
      }
      throw new ImmerleApiError(res.status, message, code, params);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // --- Admin: library ------------------------------------------------------

  /**
   * Catalog browse over the native REST API. The native DTOs are normalized into
   * the app's domain types (see catalog.ts), so these are drop-in replacements
   * for the Subsonic browse methods.
   */
  async getArtist(id: string, signal?: AbortSignal): Promise<ArtistWithAlbums> {
    const { data, error, response } = await this.api.GET('/artists/{id}', {
      params: { path: { id } },
      signal,
    });
    if (error) throw apiErr(error, 'browse.artist', response);
    return toArtistWithAlbums(data);
  }

  async getAlbum(id: string, signal?: AbortSignal): Promise<AlbumWithSongs> {
    const { data, error, response } = await this.api.GET('/albums/{id}', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'browse.album', response);
    return toAlbumWithSongs(data);
  }

  async getAlbumList(
    type: string,
    opts?: { size?: number; offset?: number; genre?: string; fromYear?: number; toYear?: number; sort?: AlbumSortKey; order?: 'asc' | 'desc' },
    signal?: AbortSignal,
  ): Promise<Album[]> {
    const { data, error, response } = await this.api.GET('/albums', {
      params: {
        query: { type, size: opts?.size, offset: opts?.offset, genre: opts?.genre, fromYear: opts?.fromYear, toYear: opts?.toYear, sort: opts?.sort, order: opts?.order },
      },
      signal,
    });
    if (error) throw apiErr(error, 'browse.albumList', response);
    return data.albums.map(toAlbum);
  }

  /** Where each initial starts in the album list for this sort; null from a server without this endpoint. */
  async getAlbumIndex(opts: { sort: AlbumSortKey; order: 'asc' | 'desc' }, signal?: AbortSignal): Promise<ListIndexView | null> {
    const { data, error, response } = await this.api.GET('/albums/index', { params: { query: opts }, signal });
    if (response.status === 404) return null;
    if (error) throw apiErr(error, 'browse.albumIndex', response);
    return data;
  }

  async getArtists(signal?: AbortSignal): Promise<Artist[]> {
    const { data, error, response } = await this.api.GET('/artists', { signal });
    if (error) throw apiErr(error, 'browse.artists', response);
    return data.artists.map(toArtist);
  }

  async getGenres(signal?: AbortSignal): Promise<Genre[]> {
    const { data, error, response } = await this.api.GET('/genres', { signal });
    if (error) throw apiErr(error, 'browse.genres', response);
    return data.genres.map(toGenre);
  }

  /** An artist's tracks, the ones this account played most first. */
  async getArtistTopSongs(id: string, count = 10, signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/artists/{id}/top-songs', { params: { path: { id }, query: { count } }, signal });
    if (error) throw apiErr(error, 'browse.artistTopSongs', response);
    return data.songs.map(toSong);
  }

  async getSongsByGenre(genre: string, count = 200, signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/songs', { params: { query: { genre, count } }, signal });
    if (error) throw apiErr(error, 'browse.songsByGenre', response);
    return data.songs.map(toSong);
  }

  /** A page of the whole library, sorted and filtered server-side. */
  async getSongs(
    opts: { sort?: SongSortKey; order?: 'asc' | 'desc'; query?: string; count?: number; offset?: number },
    signal?: AbortSignal,
  ): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/songs', { params: { query: { ...opts, query: opts.query || undefined } }, signal });
    if (error) throw apiErr(error, 'browse.songs', response);
    return data.songs.map(toSong);
  }

  /** Where each initial starts in getSongs' list for this sort and query; null from a server without this endpoint. */
  async getSongIndex(opts: { sort: SongSortKey; order: 'asc' | 'desc'; query?: string }, signal?: AbortSignal): Promise<ListIndexView | null> {
    const { data, error, response } = await this.api.GET('/songs/index', { params: { query: { ...opts, query: opts.query || undefined } }, signal });
    if (response.status === 404) return null;
    if (error) throw apiErr(error, 'browse.songIndex', response);
    return data;
  }

  /** A track's audio analysis, or null when it isn't analyzed (or the analysis is off). */
  async getSongSonic(id: string, signal?: AbortSignal): Promise<SongSonicView | null> {
    const { data, error, response } = await this.api.GET('/songs/{id}/sonic', { params: { path: { id } }, signal });
    if (response.status === 404) return null;
    if (error) throw apiErr(error, 'browse.songSonic', response);
    return data;
  }

  /** Tracks that sound like the seeds (track, album or artist ids). */
  async getSonicRadio(seeds: string[], opts: { exclude?: string[]; count?: number } = {}, signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/songs/radio', {
      params: { query: { seed: seeds, exclude: opts.exclude?.join(',') || undefined, count: opts.count } },
      signal,
    });
    if (error) throw apiErr(error, 'browse.sonicRadio', response);
    return data.songs.map(toSong);
  }

  /** Track ids reordered for smooth transitions (Auto-DJ). keepFirst pins ids[0]. */
  async autoDjOrder(ids: string[], keepFirst: boolean): Promise<string[]> {
    const { data, error, response } = await this.api.POST('/songs/autodj', { body: { ids, keepFirst } });
    if (error) throw apiErr(error, 'browse.autoDj', response);
    return data.ids ?? ids;
  }

  async getSong(id: string, signal?: AbortSignal): Promise<Song> {
    const { data, error, response } = await this.api.GET('/songs/{id}', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'browse.song', response);
    return toSong(data);
  }

  /**
   * Whether a remote (on-demand) track id has finished downloading in the
   * background, without ever triggering a download itself. Used to upgrade a
   * still-progressive-streaming track to the seekable local one once ready.
   */
  async getSongLocalStatus(id: string, signal?: AbortSignal): Promise<{ local: boolean; song?: Song }> {
    const { data, error, response } = await this.api.GET('/songs/{id}/local', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'browse.songLocalStatus', response);
    return { local: !!data.local, song: data.song ? toSong(data.song) : undefined };
  }

  /**
   * Lyrics for a song. The server parses stored LRC text into plain or synced
   * lines (same implementation as the Subsonic surface). Returns null when the
   * track has none.
   */
  async getLyrics(id: string, signal?: AbortSignal): Promise<Lyrics | null> {
    const { data, error } = await this.api.GET('/songs/{id}/lyrics', { params: { path: { id } }, signal });
    if (error) return null;
    const lines = data.lines ?? [];
    if (lines.length === 0) return null;
    return {
      synced: !!data.synced,
      lines: lines.map((l) => ({ startMs: data.synced ? (l.startMs ?? 0) : null, text: l.text ?? '' })),
    };
  }

  /** The caller's starred catalog (artists/albums/songs). */
  async getStarred(signal?: AbortSignal): Promise<Starred> {
    const { data, error, response } = await this.api.GET('/me/favorites', { signal });
    if (error) throw apiErr(error, 'browse.favorites', response);
    return toStarred(data);
  }

  /**
   * Search artists, albums, songs and public playlists (merging
   * remote-provider results), as one list ranked by relevance to the query.
   * `type` scopes the search server-side to just that result type (omit for all).
   * `localOnly` skips the online catalogs, which can take seconds to answer.
   */
  async search(
    query: string,
    type?: 'artist' | 'album' | 'song' | 'playlist' | 'radio',
    signal?: AbortSignal,
    localOnly = false,
  ): Promise<SearchHit[]> {
    const { data, error, response } = await this.api.GET('/search', {
      params: { query: { q: query, type, source: localOnly ? 'local' : undefined } },
      signal,
    });
    if (error) throw apiErr(error, 'search', response);
    return toSearchResult(data);
  }

  /**
   * Opens a public Spotify playlist found by search as an on-demand,
   * read-only playlist (nothing is imported) and returns it; navigate to its id.
   */
  async openSpotifyPlaylist(spotifyId: string): Promise<Playlist> {
    const { data, error, response } = await this.api.POST('/spotify-playlists/{spotifyId}/open', { params: { path: { spotifyId } } });
    if (error) throw apiErr(error, 'spotify.openPlaylist', response);
    return toPlaylist(data);
  }

  /**
   * Playlist CRUD over the native REST API, normalized into the app's domain
   * types — drop-in replacements for the Subsonic playlist methods. (Public /
   * collaborative playlist ops live in their own native methods below.)
   */
  async getPlaylists(signal?: AbortSignal): Promise<Playlist[]> {
    const { data, error, response } = await this.api.GET('/playlists', { signal });
    if (error) throw apiErr(error, 'playlist.list', response);
    return data.playlists.map(toPlaylist);
  }

  /**
   * The caller's auto-generated personal playlists ("Top du mois", "On
   * Repeat", "Favoris oubliés") that currently have at least one track —
   * looked up directly, independent of subscriptions.
   */
  async getCustomPlaylists(signal?: AbortSignal): Promise<Playlist[]> {
    const { data, error, response } = await this.api.GET('/me/custom-playlists', { signal });
    if (error) throw apiErr(error, 'playlist.custom', response);
    return data.playlists.map(toPlaylist);
  }

  /** Playlists made by people that immerle discover matches to the caller's listening. */
  async getDiscoverPlaylists(signal?: AbortSignal): Promise<Playlist[]> {
    const { data, error, response } = await this.api.GET('/me/discover-playlists', { signal });
    if (error) throw apiErr(error, 'playlist.discover', response);
    return data.playlists.map(toPlaylist);
  }

  async getPlaylist(id: string, signal?: AbortSignal): Promise<PlaylistWithSongs> {
    const { data, error, response } = await this.api.GET('/playlists/{id}', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'playlist.get', response);
    return toPlaylistWithSongs(data);
  }

  async createPlaylist(name: string, songIds: string[] = []): Promise<void> {
    const { error, response } = await this.api.POST('/playlists', { body: { name, ids: songIds } });
    if (error) throw apiErr(error, 'playlist.create', response);
  }

  async updatePlaylist(
    id: string,
    opts: {
      name?: string;
      comment?: string;
      public?: boolean;
      songIdToAdd?: string[];
      songIndexToRemove?: number[];
    },
  ): Promise<void> {
    const { error, response } = await this.api.PATCH('/playlists/{id}', {
      params: { path: { id } },
      body: {
        name: opts.name,
        comment: opts.comment,
        public: opts.public,
        addIds: opts.songIdToAdd,
        removeIndexes: opts.songIndexToRemove,
      },
    });
    if (error) throw apiErr(error, 'playlist.update', response);
  }

  async deletePlaylist(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/playlists/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'playlist.delete', response);
  }

  /**
   * Resolves an unresolved federated-playlist track (see `Song.unresolved`) to
   * a playable one: local catalog first, then the on-demand providers. Call
   * this before playing such a track, then play the returned song like any
   * other. Throws (404) if it can't be resolved.
   */
  async resolvePlaylistTrack(playlistId: string, position: number): Promise<Song> {
    const { data, error, response } = await this.api.POST('/playlists/{id}/tracks/{position}/resolve', {
      params: { path: { id: playlistId, position } },
    });
    if (error) throw apiErr(error, 'playlist.resolveTrack', response);
    return toSong(data);
  }

  /**
   * Per-user state (favorites, plays, play queue, now-playing) over the native
   * REST API — drop-in replacements for the Subsonic methods.
   */
  async star(opts: { id?: string; albumId?: string; artistId?: string }): Promise<void> {
    await this.toggleStar(opts, true);
  }

  async unstar(opts: { id?: string; albumId?: string; artistId?: string }): Promise<void> {
    await this.toggleStar(opts, false);
  }

  private async toggleStar(
    opts: { id?: string; albumId?: string; artistId?: string },
    on: boolean,
  ): Promise<void> {
    let res;
    if (opts.id) {
      const p = { params: { path: { id: opts.id } } } as const;
      res = on ? await this.api.PUT('/songs/{id}/star', p) : await this.api.DELETE('/songs/{id}/star', p);
    } else if (opts.albumId) {
      const p = { params: { path: { id: opts.albumId } } } as const;
      res = on ? await this.api.PUT('/albums/{id}/star', p) : await this.api.DELETE('/albums/{id}/star', p);
    } else if (opts.artistId) {
      const p = { params: { path: { id: opts.artistId } } } as const;
      res = on ? await this.api.PUT('/artists/{id}/star', p) : await this.api.DELETE('/artists/{id}/star', p);
    } else {
      return;
    }
    if (res.error) throw apiErr(res.error, 'star', res.response);
  }

  async scrobble(id: string, submission: boolean, time?: number): Promise<void> {
    const { error, response } = await this.api.POST('/scrobbles', { body: { ids: [id], submission, playedAt: time } });
    if (error) throw apiErr(error, 'scrobble', response);
  }

  /**
   * `playing` also doubles as a remote-control command: a spectator device
   * (see setPlaybackTarget) can push a new current/position/playing here and
   * the active device applies it once it notices the change (over the
   * real-time channel, see playQueueEventsUrl). The write is tagged with
   * this install's own device id (falling back to a generic label
   * pre-login) so a listener can tell "I wrote this" from "someone else did".
   */
  /**
   * `songs` (not just ids) so the server can persist each track's display
   * metadata alongside it — required for a not-yet-downloaded remote track,
   * which has no real catalog row the server could otherwise resolve it
   * from when this queue is mirrored on another device.
   */
  async savePlayQueue(
    songs: Song[],
    current?: string,
    positionMs?: number,
    playing?: boolean,
    shuffle?: boolean,
    repeat?: string,
  ): Promise<void> {
    const { error, response } = await this.api.PUT('/play-queue', {
      body: {
        ids: songs.map((s) => s.id),
        entries: songs.map((s) => ({
          id: s.id,
          title: s.title,
          artist: s.artist ?? '',
          album: s.album ?? '',
          coverArt: s.coverArt ?? '',
          duration: s.duration ?? 0,
          remote: !!s.remote,
        })),
        current,
        position: positionMs,
        playing: !!playing,
        client: this.session?.deviceId || 'immerle',
        shuffle: !!shuffle,
        repeat: repeat ?? 'off',
      },
    });
    if (error) throw apiErr(error, 'playqueue.save', response);
  }

  /** The caller's saved cross-device play queue — restore it on launch, or to see what's playing elsewhere. */
  async getPlayQueue(signal?: AbortSignal): Promise<PlayQueueSnapshot> {
    const deviceId = this.session?.deviceId;
    const { data, error, response } = await this.api.GET('/play-queue', { signal, params: { query: deviceId ? { deviceId } : {} } });
    if (error) throw apiErr(error, 'playqueue.get', response);
    return toPlayQueueSnapshot(data);
  }

  /** SSE endpoint URL for real-time play-queue updates (cross-device sync,
   * remote control). EventSource can't set headers, so the Bearer token is
   * passed via the `apiKey` query fallback — see connectPlayQueueLive in
   * ui/src/audio/store.ts. */
  playQueueEventsUrl(): string {
    const token = this.session?.token ?? '';
    const deviceId = this.session?.deviceId ?? '';
    return `${this.serverUrl}/api/v1/play-queue/events?apiKey=${encodeURIComponent(token)}&deviceId=${encodeURIComponent(deviceId)}`;
  }

  /** Recently-active app installs on this account — candidates for "cast to device". */
  async listPlaybackTargets(signal?: AbortSignal): Promise<PlaybackTarget[]> {
    const { data, error, response } = await this.api.GET('/play-queue/targets', { signal });
    if (error) throw apiErr(error, 'playqueue.targets', response);
    return (data ?? []).map((d) => ({ id: d.id ?? '', name: d.name ?? '', lastUsedAt: d.lastUsedAt }));
  }

  /** Make `deviceId` the sole active player for this account's queue; an empty id clears the restriction. */
  async setPlaybackTarget(deviceId: string): Promise<void> {
    const { error, response } = await this.api.PUT('/play-queue/target', { body: { deviceId } });
    if (error) throw apiErr(error, 'playqueue.setTarget', response);
  }

  /**
   * Send a remote-control command (toggle/next/previous/seekTo/skipTo) for the
   * active device to apply itself — an intent, not a computed snapshot. See
   * PlayQueueCommand and ui/src/audio/store.ts's sendRemoteCommand.
   */
  async sendPlayQueueCommand(cmd: PlayQueueCommand): Promise<void> {
    const { error, response } = await this.api.POST('/play-queue/commands', { body: cmd });
    if (error) throw apiErr(error, 'playqueue.command', response);
  }

  async getNowPlaying(signal?: AbortSignal): Promise<NowPlayingEntry[]> {
    const { data, error, response } = await this.api.GET('/now-playing', { signal });
    if (error) throw apiErr(error, 'nowplaying', response);
    return data.nowPlaying.map(toNowPlaying);
  }

  /**
   * Admin user management over the native REST API, normalized into the
   * Subsonic user shape the screens consume — drop-in for the Subsonic methods.
   * The Subsonic-only role flags (streamRole, …) are accepted but ignored: the
   * native model only distinguishes admins.
   */
  async getUsers(signal?: AbortSignal): Promise<SubsonicUser[]> {
    const { data, error, response } = await this.api.GET('/admin/users', { signal });
    if (error) throw apiErr(error, 'admin.users', response);
    return (data.users ?? []).map(toSubsonicUser);
  }

  async createUser(params: {
    username: string;
    password: string;
    displayName?: string;
    email?: string;
    adminRole?: boolean;
    settingsRole?: boolean;
    streamRole?: boolean;
    downloadRole?: boolean;
    playlistRole?: boolean;
  }): Promise<void> {
    const { error, response } = await this.api.POST('/admin/users', {
      body: {
        username: params.username,
        password: params.password,
        email: params.email,
        displayName: params.displayName,
        admin: params.adminRole,
      },
    });
    if (error) throw apiErr(error, 'admin.createUser', response);
  }

  async updateUser(params: {
    username: string;
    displayName?: string;
    email?: string;
    adminRole?: boolean;
    scrobblingEnabled?: boolean;
    settingsRole?: boolean;
    streamRole?: boolean;
    downloadRole?: boolean;
    playlistRole?: boolean;
  }): Promise<void> {
    const { error, response } = await this.api.PATCH('/admin/users/{username}', {
      params: { path: { username: params.username } },
      body: {
        displayName: params.displayName,
        email: params.email,
        admin: params.adminRole,
        scrobblingEnabled: params.scrobblingEnabled,
      },
    });
    if (error) throw apiErr(error, 'admin.updateUser', response);
  }

  async deleteUser(username: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/admin/users/{username}', { params: { path: { username } } });
    if (error) throw apiErr(error, 'admin.deleteUser', response);
  }

  async changePassword(username: string, password: string): Promise<void> {
    const { error, response } = await this.api.PATCH('/admin/users/{username}', {
      params: { path: { username } },
      body: { password },
    });
    if (error) throw apiErr(error, 'admin.changePassword', response);
  }

  /**
   * Public cover-art URL for a track or album id (loadable as a plain <img>, no
   * credential in the URL). Returns undefined when there is no id.
   *
   * A "generator:"-prefixed id (e.g. a chart playlist's cover) is a stored
   * builder spec (icon/title/subTitle/color/color2/angle), not a resource to
   * look up — it's unpacked into real query params against the generic
   * /cover/generator builder, instead of being opaquely URL-encoded into the
   * path like every other id.
   */
  coverArtUrl(coverArtId: string | undefined, size?: number): string | undefined {
    if (!coverArtId) return undefined;
    const generatorPrefix = 'generator:';
    const isGenerator = coverArtId.startsWith(generatorPrefix);
    const path = isGenerator ? 'generator' : encodeURIComponent(coverArtId);
    const url = `${this.serverUrl}/api/v1/cover/${path}`;
    const params: string[] = [];
    if (isGenerator) params.push(coverArtId.slice(generatorPrefix.length));
    if (size) params.push(`size=${size}`);
    // A generator cover's title/subTitle may be i18n keys, resolved
    // server-side in the requesting locale — always pass the app's current one.
    if (isGenerator) params.push(`locale=${encodeURIComponent(i18n.locale)}`);
    return params.length ? `${url}?${params.join('&')}` : url;
  }

  /**
   * A playable stream URL for a track: mints a short-lived signed URL (no
   * credential in it, safe for an <audio>/<video> src) and appends the transcode
   * options. The transcode params aren't part of the signature, so they can be
   * tweaked freely. Players mint these per track when building the queue.
   */
  async streamUrl(
    id: string,
    opts?: { maxBitRate?: number; format?: string },
    signal?: AbortSignal,
  ): Promise<string> {
    const { data, error, response } = await this.api.GET('/songs/{id}/stream-url', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'stream.url', response);
    let url = `${this.serverUrl}${data.stream}`; // signed path: /api/v1/songs/{id}/stream?exp=&sig=
    if (opts?.maxBitRate) url += `&maxBitRate=${opts.maxBitRate}`;
    if (opts?.format) url += `&format=${encodeURIComponent(opts.format)}`;
    return url;
  }

  /**
   * Short-lived signed URL to download the track's original (untranscoded) bytes.
   * Same `/stream-url` endpoint as {@link streamUrl}, but returns the `download`
   * path. The URL carries its own exp/sig, so it needs no auth header — usable
   * directly with expo-file-system. Used by the offline-downloads feature.
   */
  async downloadUrl(id: string, signal?: AbortSignal): Promise<string> {
    const { data, error, response } = await this.api.GET('/songs/{id}/stream-url', { params: { path: { id } }, signal });
    if (error || !data?.download) throw apiErr(error, 'download.url', response);
    return `${this.serverUrl}${data.download}`;
  }

  /**
   * Library-wide stats (counts + on-disk size in bytes) from `/library/stats`.
   * Falls back to deriving counts from Subsonic on a plain server (no size).
   */
  async getLibraryStats(signal?: AbortSignal): Promise<LibraryStats> {
    const { data, error, response } = await this.api.GET('/library/stats', { signal });
    if (error) throw apiErr(error, 'library.stats', response);
    return {
      artistCount: data.artists,
      albumCount: data.albums,
      songCount: data.tracks,
      totalSize: data.totalSize,
      lastScan: data.updatedAt,
    };
  }

  /** Start a library scan in the background (a no-op while one runs). `full`
   * reads every file again, even the unchanged ones. */
  async startScan(full: boolean): Promise<ScanProgress> {
    const { data, error, response } = await this.api.POST('/admin/library/scan', { params: { query: { full } } });
    if (error) throw apiErr(error, 'scan.start', response);
    return data;
  }

  async getScanProgress(signal?: AbortSignal): Promise<ScanProgress> {
    const { data, error, response } = await this.api.GET('/admin/library/scan', { signal });
    if (error) throw apiErr(error, 'scan.status', response);
    return data;
  }

  // --- Admin: library tracks (manage ANY track) ---------------------------

  /** List downloaded tracks (paginated, searchable). Admin-only. */
  async adminListTracks(
    opts: { query?: string; limit?: number; offset?: number } = {},
    signal?: AbortSignal,
  ): Promise<{ tracks: AdminTrack[]; total: number; limit: number; offset: number }> {
    const { data, error, response } = await this.api.GET('/admin/tracks', {
      params: { query: { query: opts.query, limit: opts.limit, offset: opts.offset } },
      signal,
    });
    if (error) throw apiErr(error, 'tracks_failed', response);
    return { tracks: data.tracks.map(toAdminTrack), total: data.total, limit: data.limit, offset: data.offset };
  }

  /** The admin view of these tracks, for the tag editors (unknown ids are skipped). Admin-only. */
  async adminGetTracks(ids: string[], signal?: AbortSignal): Promise<AdminTrack[]> {
    const out: AdminTrack[] = [];
    // The server takes 200 ids per call.
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error, response } = await this.api.GET('/admin/tracks', {
        params: { query: { ids: ids.slice(i, i + 200).join(',') } },
        signal,
      });
      if (error) throw apiErr(error, 'tracks_failed', response);
      out.push(...data.tracks.map(toAdminTrack));
    }
    return out;
  }

  /** Set the same fields on many tracks; fields left out are not touched. Admin-only. */
  async adminBulkUpdateTracks(ids: string[], set: Omit<TrackEdit, 'title' | 'trackNo'>) {
    const { data, error, response } = await this.api.PATCH('/admin/tracks', {
      body: { ids, set },
      fetch: (request) => fetchWithTimeout(request, LONG_REQUEST_TIMEOUT_MS),
    });
    if (error || !data) throw apiErr(error, 'track_update_failed', response);
    return data;
  }

  /**
   * Edit any track's tags (title/artist/album/album artist/genre/year/track/disc).
   * Written into the file when it allows (see `tagsWritable`). Admin-only.
   */
  async adminUpdateTrack(id: string, edit: TrackEdit): Promise<AdminTrack> {
    const { data, error, response } = await this.api.PATCH('/admin/tracks/{id}', {
      params: { path: { id } },
      body: edit,
    });
    if (error || !data) throw apiErr(error, 'track_update_failed', response);
    return toAdminTrack(data);
  }

  /**
   * Replace any track's cover from a local image. `uri` is a file/content URI
   * (image-picker result); reuses {@link uploadForm} for the multipart plumbing.
   * Admin-only.
   */
  async adminSetTrackCover(id: string, uri: string, mime = 'image/jpeg'): Promise<AdminTrack> {
    const form = new FormData();
    const name = `cover.${mime.split('/')[1] ?? 'jpg'}`;
    // React Native FormData accepts {uri,name,type}; web needs a real Blob.
    if (uri.startsWith('data:') || uri.startsWith('blob:') || uri.startsWith('http')) {
      const blob = await (await fetch(uri)).blob();
      form.append('file', blob, name);
    } else {
      form.append('file', { uri, name, type: mime } as unknown as Blob);
    }
    return toAdminTrack(await this.uploadForm<AdminTrackView>('PUT', `admin/tracks/${encodeURIComponent(id)}/cover`, form));
  }

  /** Admin: groups of tracks that sound identical (sonic duplicates). */
  async adminSonicDuplicates(signal?: AbortSignal): Promise<Song[][]> {
    const { data, error, response } = await this.api.GET('/admin/sonic/duplicates', { signal });
    if (error) throw apiErr(error, 'sonic_duplicates_failed', response);
    return (data.groups ?? []).map((g) => g.map(toSong));
  }

  /** Delete any track: its file, DB row and references. Admin-only. */
  async adminDeleteTrack(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/admin/tracks/{id}', {
      params: { path: { id } },
    });
    if (error) throw apiErr(error, 'track_delete_failed', response);
  }

  // --- Admin: dynamic providers (typed via OpenAPI) -----------------------

  /** List configured providers (with live `enabled`/`active` status). Admin-only. */
  async listProviders(signal?: AbortSignal): Promise<Provider[]> {
    const { data, error, response } = await this.api.GET('/admin/providers', { signal });
    if (error || !data) throw apiErr(error, 'providers_failed', response);
    return data.map(toProvider);
  }

  /**
   * Create or update a provider. Applied immediately: enabled → registered live,
   * disabled → removed. `config` is an opaque JSON string. Returns the full list.
   */
  async upsertProvider(p: {
    name: string;
    endpoint: string;
    config?: string;
    enabled?: boolean;
    kind?: string;
  }): Promise<Provider[]> {
    const { error, response } = await this.api.POST('/admin/providers', {
      body: {
        name: p.name,
        endpoint: p.endpoint,
        config: p.config,
        enabled: p.enabled,
        kind: p.kind,
      },
    });
    if (error) throw apiErr(error, 'provider_upsert_failed', response);
    return this.listProviders();
  }

  /** Create a dynamic HTTP provider from just its URL. The server probes the
   * remote's /capabilities to derive the name and seed the config skeleton; the
   * provider is created disabled. Returns the refreshed list. */
  async createProvider(endpoint: string): Promise<Provider[]> {
    const { error, response } = await this.api.POST('/admin/providers', { body: { endpoint } });
    if (error) throw apiErr(error, 'provider_create_failed', response);
    return this.listProviders();
  }

  /** Toggle a provider on/off; applied to the live registry immediately. */
  async setProviderEnabled(name: string, enabled: boolean): Promise<Provider> {
    const { data, error, response } = await this.api.PUT('/admin/providers/{name}/enabled', {
      params: { path: { name } },
      body: { enabled },
    });
    if (error || !data) throw apiErr(error, 'provider_enable_failed', response);
    return toProvider(data);
  }

  /** Switch one capability of a provider on/off; applied immediately. */
  async setProviderCapability(name: string, capability: string, enabled: boolean): Promise<Provider> {
    const { data, error, response } = await this.api.PUT('/admin/providers/{name}/capabilities/{capability}', {
      params: { path: { name, capability } },
      body: { enabled },
    });
    if (error || !data) throw apiErr(error, 'provider_capability_failed', response);
    return toProvider(data);
  }

  /** Delete a provider config and unregister it. Built-ins are not deletable. */
  async deleteProvider(name: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/admin/providers/{name}', {
      params: { path: { name } },
    });
    if (error) throw apiErr(error, 'provider_delete_failed', response);
  }

  /**
   * Set the provider priority order (lower = higher priority). `order` must list
   * every provider name exactly once. Order also drives the search fallback.
   */
  async reorderProviders(order: string[]): Promise<Provider[]> {
    const { data, error, response } = await this.api.PUT('/admin/providers/order', {
      body: { order },
    });
    if (error || !data) throw apiErr(error, 'provider_reorder_failed', response);
    return data.map(toProvider);
  }

  /** Recent warn/error events for a provider (newest first). Admin-only. */
  async getProviderLogs(name: string, signal?: AbortSignal): Promise<ProviderLog[]> {
    return this.request<ProviderLog[]>('GET', `admin/providers/${encodeURIComponent(name)}/logs`, undefined, signal);
  }

  /** SSE endpoint URL for the live server log stream (admin log viewer).
   * EventSource can't set headers, so the Bearer token is passed via the
   * `apiKey` query fallback — see connectLogStream in ui/src/admin/logs.ts. */
  logsStreamUrl(): string {
    const token = this.session?.token ?? '';
    return `${this.serverUrl}/api/v1/admin/logs/stream?apiKey=${encodeURIComponent(token)}`;
  }

  // --- Admin: runtime settings --------------------------------------------

  /** Current runtime settings, plus whether a restart is pending. */
  async getSettings(signal?: AbortSignal): Promise<SettingsResult> {
    const { data, error, response } = await this.api.GET('/admin/settings', { signal });
    if (error) throw apiErr(error, 'settings', response);
    return data;
  }

  /** Apply a partial settings update (send only the sub-objects that changed). */
  async updateSettings(patch: RuntimeSettingsPatch): Promise<SettingsResult> {
    const { data, error, response } = await this.api.PATCH('/admin/settings', { body: patch });
    if (error) throw apiErr(error, 'settings.update', response);
    return data;
  }

  // --- Smart playlists (rule-based) ---------------------------------------

  async listSmartPlaylists(signal?: AbortSignal): Promise<SmartPlaylist[]> {
    const { data, error, response } = await this.api.GET('/smart-playlists', { signal });
    if (error) throw apiErr(error, 'smartPlaylists.list', response);
    return (data.playlists ?? []).map(toSmartPlaylist);
  }

  async createSmartPlaylist(name: string, rules: SmartRules): Promise<SmartPlaylist> {
    const { data, error, response } = await this.api.POST('/smart-playlists', { body: { name, rules } });
    if (error) throw apiErr(error, 'smartPlaylists.create', response);
    return toSmartPlaylist(data);
  }

  async updateSmartPlaylist(id: string, name: string, rules: SmartRules): Promise<SmartPlaylist> {
    const { data, error, response } = await this.api.PUT('/smart-playlists/{id}', {
      params: { path: { id } },
      body: { name, rules },
    });
    if (error) throw apiErr(error, 'smartPlaylists.update', response);
    return toSmartPlaylist(data);
  }

  async deleteSmartPlaylist(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/smart-playlists/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'smartPlaylists.delete', response);
  }

  /** Resolve a saved smart playlist to its current tracks (ready to enqueue). */
  async getSmartPlaylistTracks(id: string, signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/smart-playlists/{id}/tracks', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'smartPlaylists.tracks', response);
    return (data.songs ?? []).map(toSong);
  }

  /** Preview ad-hoc rules without saving (for the editor). */
  async previewSmartPlaylist(rules: SmartRules, signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.POST('/smart-playlists/preview', { body: { rules }, signal });
    if (error) throw apiErr(error, 'smartPlaylists.preview', response);
    return (data.songs ?? []).map(toSong);
  }

  async getSmartPlaylistsEnabled(signal?: AbortSignal): Promise<boolean> {
    const { data, error, response } = await this.api.GET('/admin/smart-playlists', { signal });
    if (error) throw apiErr(error, 'smartPlaylists.admin', response);
    return !!data.enabled;
  }

  async setSmartPlaylistsEnabled(enabled: boolean): Promise<boolean> {
    const { data, error, response } = await this.api.PUT('/admin/smart-playlists', { body: { enabled } });
    if (error) throw apiErr(error, 'smartPlaylists.toggle', response);
    return !!data.enabled;
  }

  // --- Internet radio -----------------------------------------------------

  /** The stations the user keeps and those of the admin, and whether there is a
   * catalogue to search. */
  async listRadioStations(signal?: AbortSignal): Promise<RadioStationList> {
    const { data, error, response } = await this.api.GET('/radio', { signal });
    if (error) throw apiErr(error, 'radio.list', response);
    return data;
  }

  /** Any station, kept or not. */
  async getRadioStation(id: string, signal?: AbortSignal): Promise<RadioStation> {
    const { data, error, response } = await this.api.GET('/radio/stations/{id}', { params: { path: { id } }, signal });
    if (error) throw apiErr(error, 'radio.get', response);
    return data;
  }

  /** The countries of the radio catalogue, by code. */
  async getRadioCountries(signal?: AbortSignal): Promise<RadioCountries> {
    const { data, error, response } = await this.api.GET('/radio/countries', { signal });
    if (error) throw apiErr(error, 'radio.countries', response);
    return data.countries;
  }

  /** One page of the radio catalogue. */
  async searchRadio(search: RadioSearch, offset: number, signal?: AbortSignal): Promise<RadioPage> {
    const { data, error, response } = await this.api.GET('/radio/search', { params: { query: { ...search, offset } }, signal });
    if (error) throw apiErr(error, 'radio.search', response);
    return data;
  }

  /** Public URL of a station's locally-cached logo (no auth needed). The id can
   * contain ':' (e.g. "builtin:nrj"), which is a valid path char and is sent raw
   * — matching the admin endpoints (the server also tolerates a %3A-encoded id). */
  radioCoverUrl(id: string): string {
    return `${this.serverUrl}/api/v1/radio/stations/${id}/cover`;
  }

  /** Add stations of the catalogue for everyone, or only count them. */
  async importRadio(what: RadioImport, preview = false, signal?: AbortSignal): Promise<{ found: number; added: number }> {
    const { data, error, response } = await this.api.POST('/admin/radio/import', {
      body: { ...what, preview },
      signal,
      fetch: (request) => fetchWithTimeout(request, LONG_REQUEST_TIMEOUT_MS),
    });
    if (error) throw apiErr(error, 'radio.import', response);
    return data;
  }

  async unshareRadio(ids: string[]): Promise<void> {
    const { error, response } = await this.api.POST('/admin/radio/unshare', { body: { ids } });
    if (error) throw apiErr(error, 'radio.unshare', response);
  }

  async createRadioStation(body: RadioStationBody): Promise<RadioStation> {
    const { data, error, response } = await this.api.POST('/admin/radio/stations', { body });
    if (error) throw apiErr(error, 'radio.create', response);
    return data;
  }

  async updateRadioStation(id: string, body: RadioStationBody): Promise<RadioStation> {
    const { data, error, response } = await this.api.PUT('/admin/radio/stations/{id}', { params: { path: { id } }, body });
    if (error) throw apiErr(error, 'radio.update', response);
    return data;
  }

  async deleteRadioStation(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/admin/radio/stations/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'radio.delete', response);
  }

  /** Favorite / unfavorite a station (kept separate from track stars). */
  async setRadioLiked(id: string, liked: boolean): Promise<void> {
    const params = { params: { path: { id } } };
    const { error, response } = liked
      ? await this.api.PUT('/radio/stations/{id}/like', params)
      : await this.api.DELETE('/radio/stations/{id}/like', params);
    if (error) throw apiErr(error, 'radio.like', response);
  }

  async getRadioEnabled(signal?: AbortSignal): Promise<boolean> {
    const { data, error, response } = await this.api.GET('/admin/radio', { signal });
    if (error) throw apiErr(error, 'radio.admin', response);
    return data.enabled;
  }

  async setRadioEnabled(enabled: boolean): Promise<boolean> {
    const { data, error, response } = await this.api.PUT('/admin/radio', { body: { enabled } });
    if (error) throw apiErr(error, 'radio.toggle', response);
    return data.enabled;
  }

  // --- Wrapped (year-in-review) -------------------------------------------

  /** The caller's year-in-review (defaults to the current year server-side). */
  async getWrapped(year?: number, signal?: AbortSignal): Promise<Wrapped> {
    const { data, error, response } = await this.api.GET('/wrapped', { params: { query: { year } }, signal });
    if (error) throw apiErr(error, 'wrapped', response);
    return data;
  }

  /** Admin: whether the Wrapped feature is enabled. */
  async getWrappedEnabled(signal?: AbortSignal): Promise<boolean> {
    const { data, error, response } = await this.api.GET('/admin/wrapped', { signal });
    if (error) throw apiErr(error, 'wrapped.admin', response);
    return data.enabled;
  }

  /** Admin: turn the Wrapped feature on or off. */
  async setWrappedEnabled(enabled: boolean): Promise<boolean> {
    const { data, error, response } = await this.api.PUT('/admin/wrapped', { body: { enabled } });
    if (error) throw apiErr(error, 'wrapped.toggle', response);
    return data.enabled;
  }

  /** Admin: whether offline downloads are enabled. */
  async getOfflineEnabled(signal?: AbortSignal): Promise<boolean> {
    const { data, error, response } = await this.api.GET('/admin/offline', { signal });
    if (error) throw apiErr(error, 'offline.admin', response);
    return data.enabled;
  }

  /** Admin: turn offline downloads on or off. */
  async setOfflineEnabled(enabled: boolean): Promise<boolean> {
    const { data, error, response } = await this.api.PUT('/admin/offline', { body: { enabled } });
    if (error) throw apiErr(error, 'offline.toggle', response);
    return data.enabled;
  }

  // --- Hall of Fame (personal top-tracks ranking) -------------------------

  /** The caller's Hall of Fame, auto-created on first access. */
  async getHallOfFame(signal?: AbortSignal): Promise<HallOfFame> {
    const { data, error, response } = await this.api.GET('/hall-of-fame', { signal });
    if (error) throw apiErr(error, 'halloffame', response);
    return toHallOfFame(data);
  }

  /** Replaces the full ranked track list (reorder, add and remove all go through this). */
  async setHallOfFameOrder(ids: string[]): Promise<HallOfFame> {
    const { data, error, response } = await this.api.PUT('/hall-of-fame/tracks', { body: { ids } });
    if (error) throw apiErr(error, 'halloffame.order', response);
    return toHallOfFame(data);
  }

  /** Appends one track (the "Add to Hall of Fame" track-menu action). */
  async addToHallOfFame(trackId: string): Promise<void> {
    const { error, response } = await this.api.POST('/hall-of-fame/tracks', { body: { id: trackId } });
    if (error) throw apiErr(error, 'halloffame.add', response);
  }

  /** Sets (or, given an empty comment, clears) a track's nostalgia note. */
  async setHallOfFameNote(trackId: string, comment: string): Promise<void> {
    const { error, response } = await this.api.PATCH('/hall-of-fame/tracks/{trackId}/note', {
      params: { path: { trackId } },
      body: { comment },
    });
    if (error) throw apiErr(error, 'halloffame.note', response);
  }

  /** Admin: whether the Hall of Fame feature is enabled. */
  async getHallOfFameEnabled(signal?: AbortSignal): Promise<boolean> {
    const { data, error, response } = await this.api.GET('/admin/hall-of-fame', { signal });
    if (error) throw apiErr(error, 'halloffame.admin', response);
    return data.enabled;
  }

  /** Admin: turn the Hall of Fame feature on or off. */
  async setHallOfFameEnabled(enabled: boolean): Promise<boolean> {
    const { data, error, response } = await this.api.PUT('/admin/hall-of-fame', { body: { enabled } });
    if (error) throw apiErr(error, 'halloffame.toggle', response);
    return data.enabled;
  }

  /** Admin: local audio-analysis availability and progress. */
  async getSonicStatus(signal?: AbortSignal): Promise<SonicStatusView> {
    const { data, error, response } = await this.api.GET('/admin/sonic', { signal });
    if (error) throw apiErr(error, 'sonic.status', response);
    return data;
  }

  // --- Admin: downloads cleanup (eviction sweep) --------------------------

  async getCleanup(signal?: AbortSignal): Promise<CleanupStatus> {
    const { data, error, response } = await this.api.GET('/admin/cleanup', { signal });
    if (error || !data) throw apiErr(error, 'cleanup_failed', response);
    return {
      enabled: data.enabled ?? false,
      intervalSeconds: data.intervalSeconds ?? 0,
      maxAgeSeconds: data.maxAgeSeconds ?? 0,
    };
  }

  async setCleanupEnabled(enabled: boolean): Promise<CleanupStatus> {
    const { data, error, response } = await this.api.PUT('/admin/cleanup', { body: { enabled } });
    if (error || !data) throw apiErr(error, 'cleanup_toggle_failed', response);
    return {
      enabled: data.enabled ?? false,
      intervalSeconds: data.intervalSeconds ?? 0,
      maxAgeSeconds: data.maxAgeSeconds ?? 0,
    };
  }

  /** Run an eviction sweep now; returns the number of removed downloads. */
  async runCleanup(): Promise<number> {
    const { data, error, response } = await this.api.POST('/admin/cleanup/runs', {});
    if (error || !data) throw apiErr(error, 'cleanup_run_failed', response);
    return data.removed ?? 0;
  }

  /** Sync curated chart playlists now; returns how many synced successfully. */
  async runChartsSync(): Promise<number> {
    const { data, error, response } = await this.api.POST('/admin/charts/sync', {});
    if (error || !data) throw apiErr(error, 'charts_sync_failed', response);
    return data.synced ?? 0;
  }

  /** Admin: run concert discovery now; returns how many new matches were found. */
  async runConcertsSync(): Promise<number> {
    const { data, error, response } = await this.api.POST('/admin/concerts/sync', {});
    if (error || !data) throw apiErr(error, 'concerts_sync_failed', response);
    return data.synced ?? 0;
  }

  // --- Admin: federation ---------------------------------------------------

  /** Register this instance with the hub: bootstraps under the configured hub
   * user id and persists the hub-assigned id + private key. The HTTP exchange
   * runs server-side. Returns the refreshed runtime settings. */
  async registerInstance(): Promise<SettingsResult> {
    const { data, error, response } = await this.api.POST('/admin/federation/register');
    if (error) throw apiErr(error, 'federation.register', response);
    return data;
  }

  /** Fetch this instance's live name/sqid from the hub (the source of truth)
   * and persist them; returns the refreshed runtime settings. */
  async getFederationProfile(): Promise<SettingsResult> {
    const { data, error, response } = await this.api.GET('/admin/federation');
    if (error) throw apiErr(error, 'federation.profile', response);
    return data;
  }

  /** Push a name / sqid (editable hub handle) change to the hub. The hub
   * validates sqid uniqueness; a clash surfaces as an error. Returns the
   * refreshed runtime settings with the hub-canonical values. */
  async updateFederationInstance(name: string, sqid: string): Promise<SettingsResult> {
    const { data, error, response } = await this.api.PATCH('/admin/federation', { body: { name, sqid } });
    if (error) throw apiErr(error, 'federation.update', response);
    return data;
  }

  /** Unlink this instance from the hub: deletes hub-side data (best-effort) and
   * clears the stored identity. Returns the refreshed runtime settings. */
  async unlinkInstance(): Promise<SettingsResult> {
    const { data, error, response } = await this.api.DELETE('/admin/federation');
    if (error) throw apiErr(error, 'federation.unlink', response);
    return data;
  }

  /** Discover other instances on the hub (by sqid or name). Server-side. */
  async searchInstances(q: string, signal?: AbortSignal): Promise<InstanceSummary[]> {
    const { data, error, response } = await this.api.GET('/admin/federation/instances', { params: { query: { q } }, signal });
    if (error) throw apiErr(error, 'federation.search', response);
    return data.instances;
  }

  /** List the instances this one follows on the hub. Server-side. */
  async listSubscriptions(signal?: AbortSignal): Promise<InstanceSummary[]> {
    const { data, error, response } = await this.api.GET('/admin/federation/subscriptions', { signal });
    if (error) throw apiErr(error, 'federation.subscriptions', response);
    return data.subscriptions;
  }

  /** Follow a target instance by hub id (UUID) or sqid handle. Server-side. */
  async subscribeInstance(target: { instanceId?: string; sqid?: string }): Promise<void> {
    const { error, response } = await this.api.POST('/admin/federation/subscriptions', { body: target });
    if (error) throw apiErr(error, 'federation.subscribe', response);
  }

  /** Stop following the instance with the given hub id (UUID). Server-side. */
  async unsubscribeInstance(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/admin/federation/subscriptions/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'federation.unsubscribe', response);
  }

  // --- Social: activity (typed via OpenAPI) ---------------------------------

  async getActivity(signal?: AbortSignal): Promise<ActivityEventView[]> {
    const { data, error, response } = await this.api.GET('/activity', { signal });
    if (error) throw apiErr(error, 'activity_failed', response);
    return data;
  }

  // --- Own account (self-service display name + email) ---------------------

  async getAccount(signal?: AbortSignal): Promise<Account> {
    const { data, error, response } = await this.api.GET('/me', { signal });
    if (error) throw apiErr(error, 'account_failed', response);
    return toAccount(data);
  }

  /** Update the caller's own display name / email / language / ListenBrainz token (partial). */
  async updateAccount(patch: {
    displayName?: string;
    email?: string;
    language?: AccountLanguage;
    listenBrainzToken?: string;
  }): Promise<Account> {
    const { data, error, response } = await this.api.PATCH('/me', { body: patch });
    if (error) throw apiErr(error, 'account_update_failed', response);
    this.setDisplayName(data.displayName);
    return toAccount(data);
  }

  // --- Concert discovery ---------------------------------------------------

  /** Your upcoming, non-dismissed concert matches, soonest first. */
  async getConcerts(signal?: AbortSignal): Promise<Concert[]> {
    const { data, error, response } = await this.api.GET('/me/concerts', { signal });
    if (error) throw apiErr(error, 'concerts', response);
    return data.concerts;
  }

  /** Closes a concert match — stays dismissed even after the next daily sync. */
  async dismissConcert(id: string): Promise<void> {
    const { error, response } = await this.api.PUT('/me/concerts/{id}/dismiss', { params: { path: { id } } });
    if (error) throw apiErr(error, 'concerts.dismiss', response);
  }

  /** Admin: concert-discovery config state (API keys are write-only). */
  async getConcertsStatus(signal?: AbortSignal): Promise<ConcertsAdminStatus> {
    const { data, error, response } = await this.api.GET('/admin/concerts', { signal });
    if (error) throw apiErr(error, 'concerts.admin', response);
    return data;
  }

  /** Admin: enable/disable concert discovery, set the country to search near, and/or set the Ticketmaster/Skiddle API keys (partial). */
  async updateConcertsConfig(patch: { enabled?: boolean; country?: string; ticketmasterApiKey?: string; skiddleApiKey?: string }): Promise<ConcertsAdminStatus> {
    const { data, error, response } = await this.api.PUT('/admin/concerts', { body: patch });
    if (error) throw apiErr(error, 'concerts.adminUpdate', response);
    return data;
  }

  // --- Last.fm scrobbling ----------------------------------------------------

  /** The caller's Last.fm connection state. */
  async getLastFmStatus(signal?: AbortSignal): Promise<LastFmStatus> {
    const { data, error, response } = await this.api.GET('/me/lastfm', { signal });
    if (error) throw apiErr(error, 'lastfm.status', response);
    return data;
  }

  /** Starts the Last.fm desktop-auth handshake: mints a token and its approval URL. */
  async startLastFmConnect(): Promise<{ token: string; authUrl: string }> {
    const { data, error, response } = await this.api.POST('/me/lastfm/connect/start');
    if (error) throw apiErr(error, 'lastfm.connectStart', response);
    return data;
  }

  /** Finishes the handshake: exchanges an approved token for a session key. */
  async finishLastFmConnect(token: string): Promise<LastFmStatus> {
    const { data, error, response } = await this.api.POST('/me/lastfm/connect/finish', { body: { token } });
    if (error) throw apiErr(error, 'lastfm.connectFinish', response);
    return data;
  }

  /** Disconnects the caller's Last.fm account. */
  async disconnectLastFm(): Promise<void> {
    const { error, response } = await this.api.DELETE('/me/lastfm');
    if (error) throw apiErr(error, 'lastfm.disconnect', response);
  }

  /** Admin: Last.fm scrobbling config state (API key/secret are write-only). */
  async getLastFmAdminStatus(signal?: AbortSignal): Promise<LastFmAdminStatus> {
    const { data, error, response } = await this.api.GET('/admin/lastfm', { signal });
    if (error) throw apiErr(error, 'lastfm.admin', response);
    return data;
  }

  /** Admin: enable/disable Last.fm scrobbling and/or set the API key/shared secret (partial). */
  async updateLastFmAdminConfig(patch: { enabled?: boolean; apiKey?: string; apiSecret?: string }): Promise<LastFmAdminStatus> {
    const { data, error, response } = await this.api.PUT('/admin/lastfm', { body: patch });
    if (error) throw apiErr(error, 'lastfm.adminUpdate', response);
    return data;
  }

  // --- Bandcamp purchase import ---------------------------------------------

  /** The caller's Bandcamp connection state. */
  async getBandcampStatus(signal?: AbortSignal): Promise<BandcampStatus> {
    const { data, error, response } = await this.api.GET('/me/purchases/bandcamp', { signal });
    if (error) throw apiErr(error, 'bandcamp.status', response);
    return data;
  }

  /** Connects a Bandcamp account by validating and storing the pasted session cookie (encrypted). */
  async connectBandcamp(cookie: string): Promise<BandcampStatus> {
    const { data, error, response } = await this.api.POST('/me/purchases/bandcamp/connect', { body: { cookie } });
    if (error) throw apiErr(error, 'bandcamp.connect', response);
    return data;
  }

  /** Disconnects the caller's Bandcamp account. */
  async disconnectBandcamp(): Promise<void> {
    const { error, response } = await this.api.DELETE('/me/purchases/bandcamp');
    if (error) throw apiErr(error, 'bandcamp.disconnect', response);
  }

  /** The caller's Bandcamp purchase collection, fetched live, each item annotated with its import job status. */
  async getBandcampCollection(signal?: AbortSignal): Promise<BandcampCollectionItem[]> {
    const { data, error, response } = await this.api.GET('/me/purchases/bandcamp/collection', { signal });
    if (error) throw apiErr(error, 'bandcamp.collection', response);
    return data.items ?? [];
  }

  /** Queues one purchased Bandcamp item for download+ingest. Idempotent. */
  async importBandcampItem(item: BandcampCollectionItem): Promise<BandcampJob> {
    const { data, error, response } = await this.api.POST('/me/purchases/bandcamp/items/{saleItemType}/{saleItemId}/import', {
      params: { path: { saleItemType: item.saleItemType, saleItemId: item.saleItemId } },
      body: { itemType: item.itemType, artistName: item.artistName, itemTitle: item.itemTitle },
    });
    if (error) throw apiErr(error, 'bandcamp.import', response);
    return data;
  }

  /** The caller's Bandcamp import jobs, most recent first. */
  async getBandcampJobs(signal?: AbortSignal): Promise<BandcampJob[]> {
    const { data, error, response } = await this.api.GET('/me/purchases/bandcamp/jobs', { signal });
    if (error) throw apiErr(error, 'bandcamp.jobs', response);
    return data.jobs ?? [];
  }

  /** A user's profile: identity, recent activity, public playlists and (when
   * non-empty) their Hall of Fame top 3. Defaults to the caller when
   * `username` is omitted. */
  async getProfile(username?: string, signal?: AbortSignal): Promise<ProfileResult> {
    const { data, error, response } = await this.api.GET('/users/{username}', {
      params: { path: { username: username ?? 'me' } },
      signal,
    });
    if (error) throw apiErr(error, 'profile_failed', response);
    return { ...data, hallOfFame: toProfileHallOfFame(data.hallOfFame) };
  }

  /** Every user's public identity (id, username, display name) — the member
   * directory, for browsing to a profile. */
  async listUsers(signal?: AbortSignal): Promise<UserSummaryView[]> {
    const { data, error, response } = await this.api.GET('/users', { signal });
    if (error) throw apiErr(error, 'users_failed', response);
    return data.users;
  }

  /** A user's full Hall of Fame (read-only unless it's the caller's own — see
   * `getHallOfFame`/`setHallOfFameOrder` for editing). Backs the profile
   * page's "see all" link. */
  async getUserHallOfFame(username: string, signal?: AbortSignal): Promise<HallOfFame> {
    const { data, error, response } = await this.api.GET('/users/{username}/hall-of-fame', { params: { path: { username } }, signal });
    if (error) throw apiErr(error, 'halloffame.user', response);
    return toHallOfFame(data);
  }

  // --- Jam (real-time listening sessions) ---------------------------------

  async jamCreate(name?: string): Promise<JamResult> {
    const { data, error, response } = await this.api.POST('/jam', { body: { name } });
    if (error) throw apiErr(error, 'jam_create_failed', response);
    return data;
  }

  async jamJoin(sessionId: string): Promise<JamResult> {
    const { data, error, response } = await this.api.POST('/jam/{id}/participants', {
      params: { path: { id: sessionId } },
    });
    if (error) throw apiErr(error, 'jam_join_failed', response);
    return data;
  }

  async jamState(sessionId: string, signal?: AbortSignal): Promise<JamResult> {
    const { data, error, response } = await this.api.GET('/jam/{id}', {
      params: { path: { id: sessionId } },
      signal,
    });
    if (error) throw apiErr(error, 'jam_state_failed', response);
    return data;
  }

  /** Host-only. `position` is in milliseconds; `trackIds` is a track-id list. */
  async jamUpdate(
    sessionId: string,
    fields: { currentTrackId?: string; position?: number; state?: string; trackIds?: string[] },
  ): Promise<JamResult> {
    const { data, error, response } = await this.api.PATCH('/jam/{id}', {
      params: { path: { id: sessionId } },
      body: fields,
    });
    if (error) throw apiErr(error, 'jam_update_failed', response);
    return data;
  }

  async jamLeave(sessionId: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/jam/{id}/participants/me', {
      params: { path: { id: sessionId } },
    });
    if (error) throw apiErr(error, 'jam_leave_failed', response);
  }

  /** The session the caller is currently hosting, or `null` if none — the
   * header button's create-vs-invite state. */
  async jamMine(signal?: AbortSignal): Promise<JamResult | null> {
    const { data, error, response } = await this.api.GET('/jam/mine', { signal });
    if (response.status === 404) return null;
    if (error) throw apiErr(error, 'jam_mine_failed', response);
    return data;
  }

  /** Host-only. Re-inviting the same user just refreshes the invite. */
  async jamInvite(sessionId: string, username: string): Promise<void> {
    const { error, response } = await this.api.POST('/jam/{id}/invites', {
      params: { path: { id: sessionId } },
      body: { username },
    });
    if (error) throw apiErr(error, 'jam_invite_failed', response);
  }

  /** Pending Jam invites addressed to the caller. */
  async jamInvitesMine(signal?: AbortSignal): Promise<JamInvite[]> {
    const { data, error, response } = await this.api.GET('/jam/invites/mine', { signal });
    if (error) throw apiErr(error, 'jam_invites_failed', response);
    return data.invites;
  }

  /** Declines a pending invite (accepting is just joining the session normally). */
  async jamInviteDismiss(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/jam/invites/{id}', {
      params: { path: { id } },
    });
    if (error) throw apiErr(error, 'jam_invite_dismiss_failed', response);
  }

  /** Host-only. Ends the session and removes all participants. */
  async jamEnd(sessionId: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/jam/{id}', {
      params: { path: { id: sessionId } },
    });
    if (error) throw apiErr(error, 'jam_end_failed', response);
  }

  /** SSE endpoint URL for live Jam events. EventSource can't set headers, so the
   * Bearer token is passed via the `apiKey` query fallback. */
  jamEventsUrl(sessionId: string): string {
    const token = this.session?.token ?? '';
    return `${this.serverUrl}/api/v1/jam/${sessionId}/events?apiKey=${encodeURIComponent(token)}`;
  }

  // --- Collaborative playlists --------------------------------------------

  async addPlaylistCollaborator(playlistId: string, username: string): Promise<void> {
    const { error, response } = await this.api.POST('/playlists/{id}/collaborators', {
      params: { path: { id: playlistId } },
      body: { username },
    });
    if (error) throw apiErr(error, 'collaborator_add_failed', response);
  }

  // --- Public playlists (discovery + opt-in subscription) -----------------

  /** Browse public playlists; each carries a `subscribed` flag for the caller. */
  async getPublicPlaylists(signal?: AbortSignal): Promise<PublicPlaylistView[]> {
    const { data, error, response } = await this.api.GET('/playlists/public', { signal });
    if (error) throw apiErr(error, 'public_playlists_failed', response);
    return data;
  }

  async subscribePlaylist(playlistId: string): Promise<void> {
    const { error, response } = await this.api.PUT('/playlists/{id}/subscription', {
      params: { path: { id: playlistId } },
    });
    if (error) throw apiErr(error, 'subscribe_failed', response);
  }

  async unsubscribePlaylist(playlistId: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/playlists/{id}/subscription', {
      params: { path: { id: playlistId } },
    });
    if (error) throw apiErr(error, 'unsubscribe_failed', response);
  }

  // --- Playlist imports (external platforms) ------------------------------

  /** Available import sources and whether each is configured server-side. */
  async listImportSources(signal?: AbortSignal): Promise<ImportSource[]> {
    const { data, error, response } = await this.api.GET('/imports/sources', { signal });
    if (error || !data) throw apiErr(error, 'import_sources_failed', response);
    return data;
  }

  /** The caller's playlist imports, most recent first (no per-track items). */
  async listImports(signal?: AbortSignal): Promise<PlaylistImport[]> {
    const { data, error, response } = await this.api.GET('/imports', { signal });
    if (error || !data) throw apiErr(error, 'imports_failed', response);
    return data;
  }

  /** Queue an import of an external playlist by `source` + `ref` (id or URL). */
  async startImport(source: string, ref: string): Promise<PlaylistImport> {
    const { data, error, response } = await this.api.POST('/imports', { body: { source, ref } });
    if (error || !data) throw apiErr(error, 'import_start_failed', response);
    return data;
  }

  /**
   * Validate or modify a flagged import item. With no `query`, validates the
   * flagged candidate as-is; with a `query` ("artist title"), re-searches the
   * providers and uses the best result. Flips the item to "matched".
   */
  async resolveImportItem(importId: string, itemId: string, query?: string): Promise<PlaylistImportItem> {
    const { data, error, response } = await this.api.POST('/imports/{id}/items/{itemId}/resolve', {
      params: { path: { id: importId, itemId } },
      body: query ? { query } : {},
    });
    if (error || !data) throw apiErr(error, 'import_resolve_failed', response);
    return data;
  }

  /** One import with its per-track items, for a progress view. */
  async getImportStatus(id: string, signal?: AbortSignal): Promise<PlaylistImport> {
    const { data, error, response } = await this.api.GET('/imports/{id}', {
      params: { path: { id } },
      signal,
    });
    if (error || !data) throw apiErr(error, 'import_status_failed', response);
    return data;
  }

  // --- Personal API tokens -------------------------------------------------

  async listTokens(signal?: AbortSignal): Promise<APITokenView[]> {
    const { data, error, response } = await this.api.GET('/tokens', { signal });
    if (error) throw apiErr(error, 'tokens_failed', response);
    return data;
  }

  /** Create a token. The secret is returned ONCE in `token`. `expiresAt` is an
   * optional RFC3339 timestamp. `device` marks it as an app login session
   * (one per install) rather than a personal/CLI token — see listPlaybackTargets. */
  async createToken(name?: string, expiresAt?: string, device?: boolean): Promise<CreateTokenResponse> {
    const { data, error, response } = await this.api.POST('/tokens', { body: { name, expiresAt, device } });
    if (error) throw apiErr(error, 'token_create_failed', response);
    return data;
  }

  async revokeToken(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/tokens/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'token_revoke_failed', response);
  }

  // --- Per-account UI theme ------------------------------------------------

  /** The caller's stored theme (accent colour, etc.). */
  async getTheme(signal?: AbortSignal): Promise<ThemeSettings> {
    const { data, error, response } = await this.api.GET('/theme', { signal });
    if (error) throw apiErr(error, 'theme_failed', response);
    return data;
  }

  /**
   * Persist the caller's accent colour. Pass a CSS hex (e.g. `#3b82f6`), or an
   * empty string to clear it (server falls back to the client default).
   */
  async setTheme(accentColor: string): Promise<ThemeSettings> {
    const { data, error, response } = await this.api.PATCH('/theme', { body: { accentColor } });
    if (error) throw apiErr(error, 'theme_update_failed', response);
    return data;
  }

  // --- "Local" library: user-uploaded tracks -----------------------------

  /** The tracks the caller uploaded ("local" virtual playlist), newest first. */
  async listLocalSongs(signal?: AbortSignal): Promise<Song[]> {
    const { data, error, response } = await this.api.GET('/library/local', { signal });
    if (error) throw apiErr(error, 'library.local', response);
    return data.songs.map(toSong);
  }

  /**
   * Upload an audio file; returns the ingested track. Web: pass a File. `path`
   * is its place in an uploaded folder (the server keeps the sub-folders).
   * Throws an ImmerleApiError with code `duplicate` (409) if the same file is
   * already in the library.
   */
  async uploadTrack(
    file: File,
    signal?: AbortSignal,
    opts: { path?: string; onProgress?: (loaded: number, total: number) => void } = {},
  ): Promise<Song> {
    const form = new FormData();
    if (opts.path) form.append('path', opts.path);
    form.append('file', file, file.name);
    return toSong(await this.uploadForm<SongView>('POST', 'library/uploads', form, signal, opts.onProgress));
  }

  /** Rename one of the caller's uploaded tracks. */
  async renameTrack(id: string, title: string): Promise<Song> {
    const { data, error, response } = await this.api.PATCH('/library/tracks/{id}', { params: { path: { id } }, body: { title } });
    if (error) throw apiErr(error, 'library.renameTrack', response);
    return toSong(data);
  }

  /** Replace the cover art of one of the caller's uploaded tracks. */
  async setTrackCover(id: string, image: File): Promise<Song> {
    const form = new FormData();
    form.append('file', image, image.name);
    return toSong(await this.uploadForm<SongView>('PUT', `library/tracks/${encodeURIComponent(id)}/cover`, form));
  }

  /** Delete one of the caller's uploaded tracks (catalog row + file). */
  async deleteTrack(id: string): Promise<void> {
    const { error, response } = await this.api.DELETE('/library/tracks/{id}', { params: { path: { id } } });
    if (error) throw apiErr(error, 'library.deleteTrack', response);
  }

  /**
   * Append a local image (image-picker uri or web blob/data url) to a form under
   * `field`, handling the RN {uri,name,type} vs web Blob difference.
   */
  private async appendImage(form: FormData, field: string, uri: string, mime: string): Promise<void> {
    const name = `image.${mime.split('/')[1] ?? 'jpg'}`;
    if (uri.startsWith('data:') || uri.startsWith('blob:') || uri.startsWith('http')) {
      form.append(field, await (await fetch(uri)).blob(), name);
    } else {
      form.append(field, { uri, name, type: mime } as unknown as Blob);
    }
  }

  /** Replace a playlist's cover with a local image. Owner only. */
  async setPlaylistCover(id: string, uri: string, mime = 'image/jpeg'): Promise<void> {
    const form = new FormData();
    await this.appendImage(form, 'file', uri, mime);
    await this.uploadForm<unknown>('PUT', `playlists/${encodeURIComponent(id)}/cover`, form);
  }

  /**
   * Generate a playlist cover from a design spec (gradient/solid background + a
   * positioned text block), optionally over an uploaded background image. Owner only.
   */
  async generatePlaylistCover(id: string, spec: PlaylistCoverSpec, bgUri?: string): Promise<void> {
    const form = new FormData();
    form.append('spec', JSON.stringify(spec));
    if (bgUri) await this.appendImage(form, 'file', bgUri, 'image/jpeg');
    await this.uploadForm<unknown>('POST', `playlists/${encodeURIComponent(id)}/cover/generate`, form);
  }

  // Multipart sibling of `request`: lets the browser set the multipart boundary
  // (so we must NOT set Content-Type ourselves).
  private async uploadForm<T>(
    method: string,
    path: string,
    form: FormData,
    signal?: AbortSignal,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<T> {
    const url = `${this.serverUrl}/api/v1/${path.replace(/^\/+/, '')}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.session?.token) headers.Authorization = `Bearer ${this.session.token}`;
    // fetch can't report upload progress; XHR can.
    const res = onProgress
      ? await xhrSend(method, url, headers, form, signal, onProgress)
      : await fetch(url, { method, headers, body: form, signal });
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      let code: string | undefined;
      let params: Record<string, unknown> | undefined;
      try {
        const j = (await res.json()) as { error?: ApiError };
        code = j.error?.code;
        params = j.error?.params;
        message = j.error?.message ?? code ?? message;
      } catch {
        /* ignore non-JSON error bodies */
      }
      throw new ImmerleApiError(res.status, message, code, params);
    }
    return (await res.json()) as T;
  }
}

/** A fetch-like POST/PUT over XHR, reporting upload progress. */
function xhrSend(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: FormData,
  signal: AbortSignal | undefined,
  onProgress: (loaded: number, total: number) => void,
): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.total);
    xhr.onload = () =>
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, json: async () => JSON.parse(xhr.responseText) });
    xhr.onerror = () => reject(new TypeError('Network request failed'));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** Downloads eviction-sweep status. */
export interface CleanupStatus {
  enabled: boolean;
  intervalSeconds: number;
  maxAgeSeconds: number;
}

/** A stored UI-language preference; "" means follow the device locale. */
export type AccountLanguage = 'en' | 'fr' | '';

/** The caller's own account, editable via `/me`. */
export interface Account {
  username: string;
  displayName: string;
  email: string;
  isAdmin: boolean;
  language: AccountLanguage;
  listenBrainzToken: string;
}

/** A user's profile: identity, recent activity and public playlists. */
export interface ProfileResult {
  user: NonNullable<ProfileResponse['user']>;
  isSelf: boolean;
  activity: ActivityEventView[];
  playlists: ProfilePlaylistView[];
  /** All-time listening stats + public playlist count. */
  stats: { plays: number; listenSeconds: number; playlists: number };
  /** Top 3 tracks + total count, omitted when the user's Hall of Fame is empty. */
  hallOfFame?: { top: Song[]; total: number };
}

function toAdminTrack(v: AdminTrackView): AdminTrack {
  return {
    ...toSong(v),
    albumArtist: v.albumArtist,
    discNo: v.discNo,
    tagsWritable: v.tagsWritable,
    tagsReadOnlyReason: v.tagsReadOnlyReason as TagsReadOnlyReason | undefined,
  };
}
