import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  useLibraryStats,
  useScanProgress,
  useSettings,
  useStartScan,
  useUpdateSettings,
} from '../../src/query/admin';
import { useAdminTracks, useSonicDuplicates, useTrackMutations } from '../../src/query/tracks';
import { useAuth } from '../../src/auth/store';
import { Song } from '../../src/api/subsonic/types';
import { AdminTrack } from '../../src/api/immerle/types';
import { Badge, Button, Card, ErrorState, Field, Loading } from '../../src/components/ui';
import { AdminHeader, AdminScroll, CardTitle, IconTile } from '../../src/components/AdminUI';
import { CoverArt } from '../../src/components/CoverArt';
import { Ionicon } from '../../src/components/Ionicon';
import { formatBytes, formatCount, formatDateTime, formatDuration } from '../../src/utils/format';
import { useColors } from '../../src/theme/colors';
import { useT } from '../../src/i18n/store';
import { confirm } from '../../src/utils/confirm';
import { text } from '../../src/theme/text';
import { Switch } from '../../src/components/Switch';

const PAGE_SIZE = 50;

/** Library admin: stats, full / incremental scan with live progress, the
 * automatic scan cadence, then the downloaded tracks (edit/delete). */
export default function AdminScan() {
  const t = useT();
  const colors = useColors();
  const stats = useLibraryStats();
  const progress = useScanProgress();
  const startScan = useStartScan();

  const scanning = progress.data?.scanning ?? false;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <AdminScroll
        header={<AdminHeader title={t('admin.scan.title')} subtitle={t('admin.scan.headerSubtitle')} />}
      >
        <View className="flex-row flex-wrap gap-2.5">
          <StatTile icon="people" label={t('admin.scan.artists')} value={formatCount(stats.data?.artistCount)} />
          <StatTile icon="albums" label={t('admin.scan.albums')} value={formatCount(stats.data?.albumCount)} />
          <StatTile icon="musical-notes" label={t('admin.scan.songs')} value={formatCount(stats.data?.songCount)} />
          <StatTile icon="server" label={t('admin.scan.space')} value={stats.data ? formatBytes(stats.data.totalSize) : '—'} />
        </View>
        {stats.data?.lastScan ? (
          <Text className="px-1 text-xs text-muted">{t('admin.scan.lastScan', { date: formatDateTime(stats.data.lastScan) })}</Text>
        ) : null}

        <Card className="gap-3">
          <CardTitle
            icon={scanning ? 'sync' : 'checkmark-circle'}
            color={scanning ? colors.primary : colors.success}
            title={scanning ? t('admin.scan.scanning') : t('admin.scan.upToDate')}
          />

          {scanning ? (
            <View className="gap-1.5">
              <View className="h-2 w-full overflow-hidden rounded-full bg-surface-alt">
                <View className="h-full rounded-full bg-primary" style={{ width: '40%' }} />
              </View>
              <Text className="text-xs text-muted">
                {t('admin.scan.itemsProcessed', { value: formatCount(progress.data?.count) })}
              </Text>
            </View>
          ) : (
            <Text className="text-sm text-muted">
              {t('admin.scan.idleDescription')}
            </Text>
          )}

          <View className="pt-1">
            <Button
              title={t('admin.scan.full')}
              icon="refresh-circle"
              disabled={scanning}
              loading={startScan.isPending}
              onPress={() => startScan.mutate()}
            />
          </View>
        </Card>

        <ScanConfigCard />
        <TracksCard />
        <DuplicatesCard />
      </AdminScroll>
    </>
  );
}

/** Automatic scan cadence (runtime settings). Self-hides when the instance
 * doesn't expose the settings endpoint. */
function ScanConfigCard() {
  const t = useT();
  const q = useSettings();
  const update = useUpdateSettings();
  const [interval, setIntervalS] = useState('');
  const [watch, setWatch] = useState(false);

  useEffect(() => {
    const s = q.data?.settings.scan;
    if (!s) return;
    setIntervalS(String(Number(((s.intervalSeconds ?? 0) / 60).toFixed(2))));
    setWatch(s.watch ?? false);
  }, [q.data?.settings.scan]);

  if (!q.data) return null;
  const pendingWatch = (q.data.pendingRestart ?? []).includes('scan.watch');

  const save = () =>
    update.mutate({ scan: { intervalSeconds: Math.round((Number(interval.replace(',', '.')) || 0) * 60), watch } });

  return (
    <Card className="gap-3">
      <CardTitle icon="time-outline" title={t('admin.scan.autoScan')} />
      <Field
        label={t('admin.scan.intervalLabel')}
        keyboardType="number-pad"
        value={interval}
        onChangeText={setIntervalS}
      />
      <View className="flex-row items-center justify-between rounded-xl bg-surface-alt px-3 py-2">
        <View className="flex-1 flex-row items-center gap-2 pr-2">
          <Text className="text-sm text-foreground">{t('admin.scan.watchFiles')}</Text>
          <Badge label={t('admin.scan.restart')} tone="default" />
        </View>
        <Switch accessibilityLabel={t('admin.scan.watchFiles')} value={watch} onValueChange={setWatch} />
      </View>
      {pendingWatch ? (
        <Text className="text-xs text-danger">{t('admin.scan.restartNotice')}</Text>
      ) : null}
      <View className="flex-row justify-end pt-1">
        <Button title={t('admin.scan.save')} size="sm" icon="save-outline" loading={update.isPending} onPress={save} />
      </View>
    </Card>
  );
}

/** Downloaded tracks: search, edit metadata/cover, delete. Self-hides when the
 * instance doesn't expose library admin. */
function TracksCard() {
  const t = useT();
  const client = useAuth((s) => s.client);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useAdminTracks(query, PAGE_SIZE, page * PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);

  if (!client?.has('libraryAdmin')) return null;

  const tracks = q.data?.tracks ?? [];
  const total = q.data?.total ?? 0;
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min((page + 1) * PAGE_SIZE, total);

  const onSearch = (v: string) => {
    setQuery(v);
    setPage(0);
  };

  return (
    <Card className="gap-3">
      <CardTitle icon="musical-notes" title={t('admin.tracks.title')} />
      <Text className="text-xs text-muted">{t('admin.tracks.trackCount', { count: total })}</Text>
      <Field
        label={t('admin.tracks.searchLabel')}
        placeholder={t('admin.tracks.searchPlaceholder')}
        autoCapitalize="none"
        value={query}
        onChangeText={onSearch}
      />

      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('admin.tracks.loadError')} onRetry={q.refetch} />
      ) : tracks.length === 0 ? (
        <Text className="py-8 text-center text-muted">{t('admin.tracks.empty')}</Text>
      ) : (
        <View className="overflow-hidden rounded-xl bg-surface-alt">
          {tracks.map((track, i) => (
            <TrackRow
              key={track.id}
              track={track}
              first={i === 0}
              expanded={expanded === track.id}
              onToggle={() => setExpanded((cur) => (cur === track.id ? null : track.id))}
            />
          ))}
        </View>
      )}

      {total > PAGE_SIZE ? (
        <View className="flex-row items-center justify-between pt-1">
          <Button
            title={t('admin.tracks.prev')}
            size="sm"
            variant="secondary"
            icon="chevron-back"
            disabled={page === 0}
            onPress={() => setPage((p) => Math.max(0, p - 1))}
          />
          <Text className="text-xs text-muted">{t('admin.tracks.range', { from, to, total })}</Text>
          <Button
            title={t('admin.tracks.next')}
            size="sm"
            variant="secondary"
            icon="chevron-forward"
            disabled={to >= total}
            onPress={() => setPage((p) => p + 1)}
          />
        </View>
      ) : null}
    </Card>
  );
}

/** The copy worth keeping in a group: best bitrate, then the biggest file. */
function bestCopy(group: Song[]): string | undefined {
  return [...group].sort((a, b) => (b.bitRate ?? 0) - (a.bitRate ?? 0) || (b.size ?? 0) - (a.size ?? 0))[0]?.id;
}

/** Admin: groups of tracks that sound identical, to delete the extra copies. */
function DuplicatesCard() {
  const t = useT();
  const client = useAuth((s) => s.client);
  const [asked, setAsked] = useState(false);
  const q = useSonicDuplicates(asked);
  const { remove } = useTrackMutations();

  if (!client?.isFeatureEnabled('sonicDuplicates')) return null;

  const confirmDelete = (track: Song) =>
    confirm({
      title: t('admin.tracks.deleteConfirmTitle'),
      message: t('admin.tracks.deleteConfirmMessage', { title: track.title }),
      confirmLabel: t('admin.tracks.delete'),
      onConfirm: () => remove.mutate(track.id),
    });

  return (
    <Card className="gap-3">
      <CardTitle icon="copy-outline" title={t('admin.duplicates.title')} />
      <Text className="text-xs text-muted">{t('admin.duplicates.description')}</Text>
      {!asked ? (
        <Button title={t('admin.duplicates.search')} icon="search" variant="secondary" onPress={() => setAsked(true)} />
      ) : q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('admin.duplicates.loadError')} onRetry={q.refetch} />
      ) : !q.data?.length ? (
        <Text className="py-4 text-center text-muted">{t('admin.duplicates.none')}</Text>
      ) : (
        <>
          <Text className="text-xs text-muted">{t('admin.duplicates.groupCount', { count: q.data.length })}</Text>
          {q.data.map((group) => {
            const keep = bestCopy(group);
            return (
              <View key={group.map((s) => s.id).join()} className="overflow-hidden rounded-xl bg-surface-alt">
                {group.map((track, i) => (
                  <View key={track.id} className={`flex-row items-center gap-3 px-3 py-2.5 ${i ? 'border-t border-border' : ''}`}>
                    <CoverArt coverArt={track.coverArt} size={40} rounded="rounded-md" />
                    <View className="flex-1">
                      <Text numberOfLines={1} className="text-sm text-foreground">
                        {track.title} · {track.artist}
                      </Text>
                      <Text numberOfLines={1} className="text-xs text-muted">
                        {[track.album, track.suffix?.toUpperCase(), track.bitRate ? `${track.bitRate} kbps` : '', track.size ? formatBytes(track.size) : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                    {track.id === keep ? (
                      <Badge label={t('admin.duplicates.keep')} tone="primary" />
                    ) : (
                      <Button title={t('admin.tracks.delete')} size="sm" icon="trash-outline" variant="danger" loading={remove.isPending && remove.variables === track.id} onPress={() => confirmDelete(track)} />
                    )}
                  </View>
                ))}
              </View>
            );
          })}
        </>
      )}
    </Card>
  );
}

function TrackRow({
  track,
  first,
  expanded,
  onToggle,
}: {
  track: AdminTrack;
  first: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const colors = useColors();
  const { update, uploadCover, remove } = useTrackMutations();

  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist ?? '');
  const [album, setAlbum] = useState(track.album ?? '');
  const [albumArtist, setAlbumArtist] = useState(track.albumArtist ?? '');
  const [genre, setGenre] = useState(track.genre ?? '');
  const [year, setYear] = useState(track.year ? String(track.year) : '');
  const [trackNo, setTrackNo] = useState(track.track ? String(track.track) : '');
  const [discNo, setDiscNo] = useState(track.discNo ? String(track.discNo) : '');

  // The last save/cover result knows best: a write can fail on a file that
  // looked writable (e.g. a corrupt one).
  const latest = update.data ?? uploadCover.data ?? track;
  const readOnlyReason = latest.tagsWritable ? undefined : (latest.tagsReadOnlyReason ?? 'read_only');

  const save = () =>
    update.mutate({
      id: track.id,
      edit: {
        title: title.trim(),
        artist: artist.trim(),
        album: album.trim(),
        albumArtist: albumArtist.trim(),
        genre: genre.trim(),
        year: Number(year) || 0,
        trackNo: Number(trackNo) || 0,
        discNo: Number(discNo) || 0,
      },
    });

  const pickCover = async () => {
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (res.canceled || !res.assets?.length) return;
    const asset = res.assets[0];
    uploadCover.mutate({ id: track.id, uri: asset.uri, mime: asset.mimeType ?? 'image/jpeg' });
  };

  const confirmDelete = () =>
    confirm({
      title: t('admin.tracks.deleteConfirmTitle'),
      message: t('admin.tracks.deleteConfirmMessage', { title: track.title }),
      confirmLabel: t('admin.tracks.delete'),
      onConfirm: () => remove.mutate(track.id),
    });

  return (
    <View className={first ? '' : 'border-t border-border'}>
      <Pressable onPress={onToggle} className="flex-row items-center gap-3 px-3 py-2.5 web:hover:bg-surface-alt active:bg-surface-alt">
        <CoverArt coverArt={track.coverArt} size={44} />
        <View className="flex-1">
          <Text className={text.card} numberOfLines={1}>
            {track.title}
          </Text>
          <Text className="text-xs text-muted" numberOfLines={1}>
            {track.artist} · {track.album}
          </Text>
        </View>
        <Text className="text-xs text-muted" style={{ fontVariant: ['tabular-nums'] }}>{formatDuration(track.duration)}</Text>
        <Ionicon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>

      {expanded ? (
        <View className="gap-2 px-3 pb-3">
          <View className="flex-row items-center gap-3">
            <CoverArt coverArt={track.coverArt} size={64} />
            <View className="flex-1">
              <Button
                title={t('admin.tracks.changeCover')}
                size="sm"
                variant="secondary"
                icon="image-outline"
                loading={uploadCover.isPending}
                onPress={pickCover}
              />
            </View>
          </View>

          {readOnlyReason ? (
            <View accessibilityRole="alert" className="flex-row items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3">
              <Ionicon name="lock-closed-outline" size={18} color={colors.danger} />
              <Text className="flex-1 text-xs text-foreground">{t(`admin.tracks.readOnly.${readOnlyReason}`)}</Text>
            </View>
          ) : (
            <View className="flex-row items-center gap-2">
              <Ionicon name="document-text-outline" size={16} color={colors.muted} />
              <Text className="flex-1 text-xs text-muted">{t('admin.tracks.writesToFile')}</Text>
            </View>
          )}

          <Field label={t('admin.tracks.titleLabel')} value={title} onChangeText={setTitle} maxLength={512} />
          <Field label={t('admin.tracks.artistLabel')} value={artist} onChangeText={setArtist} maxLength={512} />
          <Field label={t('admin.tracks.albumLabel')} value={album} onChangeText={setAlbum} maxLength={512} />
          <Field label={t('admin.tracks.albumArtistLabel')} value={albumArtist} onChangeText={setAlbumArtist} maxLength={512} />
          <Field label={t('admin.tracks.genreLabel')} value={genre} onChangeText={setGenre} maxLength={512} />
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Field label={t('admin.tracks.yearLabel')} keyboardType="number-pad" value={year} onChangeText={setYear} maxLength={4} />
            </View>
            <View className="flex-1">
              <Field label={t('admin.tracks.trackNoLabel')} keyboardType="number-pad" value={trackNo} onChangeText={setTrackNo} maxLength={4} />
            </View>
            <View className="flex-1">
              <Field label={t('admin.tracks.discNoLabel')} keyboardType="number-pad" value={discNo} onChangeText={setDiscNo} maxLength={3} />
            </View>
          </View>
          {update.isError ? <Text className="text-xs text-danger">{t('admin.tracks.saveError')}</Text> : null}

          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button title={t('admin.tracks.save')} size="sm" icon="checkmark" loading={update.isPending} onPress={save} />
            </View>
            <Button title={t('admin.tracks.delete')} size="sm" icon="trash-outline" variant="danger" loading={remove.isPending} onPress={confirmDelete} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function StatTile({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <View className="min-w-[46%] flex-1 flex-row items-center gap-3 rounded-xl bg-surface p-3.5">
      <IconTile icon={icon} />
      <View className="flex-1">
        <Text className="text-xl font-bold text-foreground" numberOfLines={1}>
          {value}
        </Text>
        <Text className="text-xs text-muted">{label}</Text>
      </View>
    </View>
  );
}
