import { useMemo } from 'react';
import { Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { areaColor } from '../../src/theme/plumage';
import { heading } from '../../src/utils/heading';
import { LinkPressable } from '../../src/components/LinkPressable';
import { useAlbumList, useStarred } from '../../src/query/library';
import { useCustomPlaylists, useDiscoverPlaylists } from '../../src/query/playlists';
import { useConcerts, useDismissConcert } from '../../src/query/concerts';
import { useAuth } from '../../src/auth/store';
import { usePlayer } from '../../src/audio/store';
import { useDownloads, OfflineEntry } from '../../src/offline/store';
import { useOfflineCatalog } from '../../src/offline/catalog';
import { ScrollRow } from '../../src/components/ScrollRow';
import { AlbumTile } from '../../src/components/AlbumCard';
import { AlbumRanking } from '../../src/components/AlbumRanking';
import { ResumeHero, resumeHeroHeight } from '../../src/components/ResumeHero';
import { MediaTile } from '../../src/components/MediaTile';
import { TileRowsSkeleton } from '../../src/components/skeletons';
import { CoverArt } from '../../src/components/CoverArt';
import { PlaylistCover } from '../../src/components/PlaylistCover';
import { Ionicon } from '../../src/components/Ionicon';
import { Button, Card, IconButton, SectionHeader, Skeleton } from '../../src/components/ui';
import { WIDE_BREAKPOINT } from '../../src/theme/layout';
import { useColors } from '../../src/theme/colors';
import { Album, Playlist, Song } from '../../src/api/subsonic/types';
import { useT } from '../../src/i18n/store';
import { autoPlaylistName } from '../../src/i18n/autoPlaylists';

const TILE = 150;
/** Random picks are an aside: smaller than what the listener chose. */
const SMALL_TILE = 120;

/** Shortcut chip: background close to the page (subtle surface tint), icon/label in the accent color. */
function ShortcutChip({ icon, label, href, color }: { icon: string; label: string; href: string; color?: string }) {
  const colors = useColors();
  return (
    <LinkPressable href={href} className="flex-row items-center gap-2 rounded-full bg-surface-alt px-4 py-2 web:hover:brightness-hover active:opacity-70">
      <Ionicon name={icon} size={16} color={color ?? colors.foreground} />
      <Text className="text-sm font-semibold text-foreground">{label}</Text>
    </LinkPressable>
  );
}

/** Quick access to the "fake playlists" (liked/local/hall of fame/etc.) — same
 * destinations as the Playlists tab, offered here too since Home is the
 * default landing screen. */
function QuickAccessRow() {
  const t = useT();
  const canSmart = useAuth((s) => s.client?.isFeatureEnabled('smartPlaylists') ?? false);
  const canRadio = useAuth((s) => s.client?.isFeatureEnabled('internetRadio') ?? false);
  const canHallOfFame = useAuth((s) => s.client?.isFeatureEnabled('hallOfFame') ?? false);

  return (
    <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
      <ShortcutChip icon="heart" color={areaColor.liked} label={t('home.playlists.likedTracks')} href="/liked" />
      <ShortcutChip icon="cloud-upload" color={areaColor.local} label={t('components.sidebar.localSongs')} href="/local" />
      {canHallOfFame ? (
        <ShortcutChip icon="trophy" color={areaColor.hallOfFame} label={t('components.sidebar.hallOfFame')} href="/halloffame" />
      ) : null}
      {canSmart ? (
        <ShortcutChip icon="sparkles" label={t('smart.title')} href="/smart-playlists" />
      ) : null}
      {canRadio ? <ShortcutChip icon="radio" color={areaColor.radio} label={t('radio.title')} href="/radios" /> : null}
    </ScrollRow>
  );
}

/** Shown on Home when the server can't be reached, with a retry button —
 * the tracks actually available offline are listed separately below. */
function OfflineBanner({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const t = useT();
  const colors = useColors();
  return (
    <View className="px-4 pb-2 pt-2">
      <Card className="flex-row items-center gap-3">
        <Ionicon name="cloud-offline-outline" size={22} color={colors.muted} />
        <Text className="flex-1 text-base font-semibold text-foreground">{t('home.home.offlineTitle')}</Text>
        <Button title={t('home.home.retry')} variant="secondary" size="sm" loading={retrying} onPress={onRetry} />
      </Card>
    </View>
  );
}

/** Closable banner for the single nearest upcoming concert match (concert
 * discovery searches every configured source for your top-listened artists
 * near the admin-configured country). Dismissing it just moves on to the
 * next-soonest match, if any — dismissal is permanent per concert, persisted
 * server-side. */
function ConcertBanner() {
  const t = useT();
  const colors = useColors();
  const concerts = useConcerts();
  const dismiss = useDismissConcert();
  const next = concerts.data?.[0];
  if (!next) return null;

  const date = new Date(next.startTime).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const place = [next.venue, next.city].filter(Boolean).join(', ');

  return (
    <View className="px-4 pb-2 pt-2">
      <Card className="flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-full bg-primary/15">
          <Ionicon name="megaphone" size={20} color={colors.primary} />
        </View>
        <View className="flex-1">
          <Text numberOfLines={1} className="text-sm font-semibold text-foreground">
            {t('home.concerts.bannerTitle', { artist: next.artistName })}
          </Text>
          <Text numberOfLines={1} className="text-xs text-muted">
            {place ? `${place} · ${date}` : date}
          </Text>
        </View>
        {next.url ? (
          <Button title={t('home.concerts.tickets')} variant="secondary" size="sm" onPress={() => Linking.openURL(next.url!)} />
        ) : null}
        <IconButton
          name="close"
          size={18}
          color={colors.muted}
          accessibilityLabel={t('home.concerts.dismiss')}
          onPress={() => dismiss.mutate(next.id)}
        />
      </Card>
    </View>
  );
}

/** An offline entry carries enough to play it (the file is resolved locally). */
function toSong(e: OfflineEntry): Song {
  return { id: e.id, title: e.title, artist: e.artist, album: e.album, coverArt: e.coverArt, duration: e.duration };
}

/** Same carousel look as the online album rows, but built from whatever is
 * actually saved for offline playback. */
function OfflineTracksRow() {
  const t = useT();
  const entries = useDownloads((s) => s.entries);
  const list = useMemo(() => Object.values(entries).sort((a, b) => b.downloadedAt - a.downloadedAt), [entries]);
  if (!list.length) return null;

  const play = (index: number) => void usePlayer.getState().playSongs(list.map(toSong), index);

  return (
    <View>
      <SectionHeader title={t('home.home.availableOffline')} />
      <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {list.map((e, i) => (
          <Pressable key={e.id} onPress={() => play(i)} style={{ width: TILE }} className="mr-3 web:hover:brightness-hover active:opacity-70">
            <CoverArt coverArt={e.coverArt} size={TILE} rounded="rounded-xl" />
            <Text numberOfLines={1} className="mt-2 text-sm font-semibold text-foreground">
              {e.title}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted">
              {e.artist}
            </Text>
          </Pressable>
        ))}
      </ScrollRow>
    </View>
  );
}

/** Fully-downloaded albums (cover + name + artist), navigable offline since
 * album/[id] falls back to this same snapshot when the server is unreachable. */
function OfflineAlbumsRow() {
  const t = useT();
  const albums = Object.values(useOfflineCatalog((s) => s.albums));
  if (!albums.length) return null;
  return (
    <View>
      <SectionHeader title={t('home.home.offlineAlbums')} />
      <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {albums.map((a) => (
          <LinkPressable key={a.id} href={`/album/${a.id}`} style={{ width: TILE }} className="mr-3 web:hover:brightness-hover active:opacity-70">
            <CoverArt coverArt={a.coverArt} size={TILE} rounded="rounded-xl" />
            <Text numberOfLines={1} className="mt-2 text-sm font-semibold text-foreground">
              {a.name}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted">
              {a.artist}
            </Text>
          </LinkPressable>
        ))}
      </ScrollRow>
    </View>
  );
}

/** Fully-downloaded playlists, same idea as OfflineAlbumsRow. */
function OfflinePlaylistsRow() {
  const t = useT();
  const playlists = Object.values(useOfflineCatalog((s) => s.playlists));
  if (!playlists.length) return null;
  return (
    <View>
      <SectionHeader title={t('home.home.offlinePlaylists')} />
      <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {playlists.map((p) => (
          <LinkPressable key={p.id} href={`/playlist/${p.id}`} style={{ width: TILE }} className="mr-3 web:hover:brightness-hover active:opacity-70">
            <PlaylistCover coverArt={p.coverArt} covers={[]} size={TILE} rounded="rounded-xl" fallbackIcon="list" />
            <Text numberOfLines={1} className="mt-2 text-sm font-semibold text-foreground">
              {p.name}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted">
              {t('media.playlist.trackCount', { count: p.songs.length })}
            </Text>
          </LinkPressable>
        ))}
      </ScrollRow>
    </View>
  );
}

/**
 * "Made to measure" playlists (Top du mois/On Repeat/Favoris oubliés) — the
 * server already omits any with 0 tracks; filtered again here defensively
 * since a playlist can go stale between a sync and the next one.
 */
function CustomPlaylistsRow({ title, playlists }: { title: string; playlists: Playlist[] | undefined }) {
  const t = useT();
  const nonEmpty = (playlists ?? []).filter((p) => (p.songCount ?? 0) > 0);
  if (nonEmpty.length === 0) return null;
  return (
    <View>
      <SectionHeader title={title} />
      <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {nonEmpty.map((p) => (
          <MediaTile
            key={p.id}
            kind="playlist"
            id={p.id}
            size={TILE}
            className="mr-3"
            cover={<PlaylistCover coverArt={p.coverArt} covers={p.coverArts ?? []} size={TILE} rounded="rounded-xl" fallbackIcon="list" />}
            title={autoPlaylistName(t, p.autoPlaylistKind, p.name)}
            subtitle={t('media.playlist.trackCount', { count: p.songCount ?? 0 })}
          />
        ))}
      </ScrollRow>
    </View>
  );
}

/** Horizontal album carousel. */
function AlbumRow({ title, albums, size = TILE }: { title: string; albums: Album[] | undefined; size?: number }) {
  if (!albums || albums.length === 0) return null;
  return (
    <View>
      <SectionHeader title={title} />
      <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {albums.map((a) => (
          <AlbumTile key={a.id} album={a} size={size} />
        ))}
      </ScrollRow>
    </View>
  );
}

/**
 * Home: the last album up top, ready to resume, then recent plays and
 * server-computed suggestions.
 */
export default function Home() {
  const t = useT();
  const displayName = useAuth((s) => s.displayName ?? s.client?.username);
  const recentlyPlayed = useAlbumList('recent');
  const frequent = useAlbumList('frequent');
  const random = useAlbumList('random');
  const starred = useStarred();
  const customPlaylists = useCustomPlaylists();
  const discoverPlaylists = useDiscoverPlaylists();

  const loading = recentlyPlayed.isLoading && frequent.isLoading && random.isLoading;
  // All three failing (rather than just one) is a reasonable proxy for "the
  // server is unreachable" — there's no dedicated connectivity check today.
  const offline = recentlyPlayed.isError && frequent.isError && random.isError;
  const retrying = recentlyPlayed.isFetching || frequent.isFetching || random.isFetching;
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const last = recentlyPlayed.data?.[0];
  const greeting = t('home.home.greetingNamed', { name: displayName ?? t('home.home.defaultName') });
  const retry = () => {
    void recentlyPlayed.refetch();
    void frequent.refetch();
    void random.refetch();
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {last && !offline ? (
          <ResumeHero album={last} greeting={greeting} />
        ) : loading ? (
          <Skeleton radius={0} style={{ height: resumeHeroHeight(wide) }} />
        ) : (
          <Text {...heading(1)} className="px-4 pb-1 pt-4 text-3xl font-bold tracking-tight text-foreground">{greeting}</Text>
        )}

        <View className="pb-2 pt-3">
          <QuickAccessRow />
        </View>

        {!offline ? <ConcertBanner /> : null}

        {offline ? (
          <>
            <OfflineBanner onRetry={retry} retrying={retrying} />
            <OfflineAlbumsRow />
            <OfflinePlaylistsRow />
            <OfflineTracksRow />
          </>
        ) : loading ? (
          <TileRowsSkeleton size={TILE} />
        ) : (
          <>
            {/* The first one is already at the top. */}
            <AlbumRow title={t('home.home.recentlyPlayed')} albums={recentlyPlayed.data?.slice(1)} />
            <CustomPlaylistsRow title={t('home.home.customPlaylists')} playlists={customPlaylists.data} />
            <CustomPlaylistsRow title={t('home.home.discoverPlaylists')} playlists={discoverPlaylists.data} />
            {frequent.data?.length ? (
              <View>
                <SectionHeader title={t('home.home.mostPlayed')} />
                <AlbumRanking albums={frequent.data} />
              </View>
            ) : null}
            {starred.data?.album?.length ? <AlbumRow title={t('home.home.favorites')} albums={starred.data.album} /> : null}
            <AlbumRow title={t('home.home.random')} albums={random.data} size={SMALL_TILE} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
