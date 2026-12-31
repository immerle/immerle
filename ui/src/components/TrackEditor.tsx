import { ReactNode, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { create } from 'zustand';
import { AdminTrack } from '../api/immerle/types';
import { useAdminTracksById, useTrackMutations } from '../query/tracks';
import { useColors } from '../theme/colors';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { text } from '../theme/text';
import { useT } from '../i18n/store';
import { tError } from '../i18n';
import { useToast } from '../stores/toast';
import { BULK_FIELDS, EDIT_FIELDS, EditField, FieldValues, buildEdit, readOnlyCounts, sharedValues } from '../utils/tagEdit';
import { CoverArt } from './CoverArt';
import { Ionicon } from './Ionicon';
import { SuggestField, SuggestKind } from './SuggestField';
import { Button, ErrorState, Field, IconButton, Loading } from './ui';

/** Opens the tag editor over the current screen, on one track or a selection. */
export const useTrackEditor = create<{
  ids: string[] | null;
  onSaved?: () => void;
  open: (ids: string[], onSaved?: () => void) => void;
  close: () => void;
}>((set) => ({
  ids: null,
  open: (ids, onSaved) => set({ ids, onSaved }),
  close: () => set({ ids: null, onSaved: undefined }),
}));

const LABEL: Record<EditField, string> = {
  title: 'titleLabel',
  artist: 'artistLabel',
  album: 'albumLabel',
  albumArtist: 'albumArtistLabel',
  genre: 'genreLabel',
  year: 'yearLabel',
  trackNo: 'trackNoLabel',
  discNo: 'discNoLabel',
};
const SUGGEST: Partial<Record<EditField, SuggestKind>> = { artist: 'artist', albumArtist: 'artist', album: 'album', genre: 'genre' };
const MAX_LEN: Partial<Record<EditField, number>> = { year: 4, trackNo: 4, discNo: 3 };

async function pickImage() {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return null;
  }
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  return res.canceled || !res.assets?.length ? null : res.assets[0];
}

/**
 * The tag editor. On one track every field is editable; on several, like
 * iTunes, each field shows the shared value or "Multiple values", and only the
 * fields ticked (ticked by typing) are applied to all of them.
 */
export function TrackInfoForm({ tracks, onSaved, actions }: { tracks: AdminTrack[]; onSaved?: () => void; actions?: ReactNode }) {
  const t = useT();
  const colors = useColors();
  const { update, bulkUpdate, uploadCover, bulkCover } = useTrackMutations();
  const bulk = tracks.length > 1;
  const fields = bulk ? BULK_FIELDS : EDIT_FIELDS;
  const initial = useMemo(() => sharedValues(tracks), [tracks]);
  const blank = (f: EditField) => initial[f] ?? '';
  const [values, setValues] = useState<FieldValues>(() => Object.fromEntries(EDIT_FIELDS.map((f) => [f, blank(f)])) as FieldValues);
  const [changed, setChanged] = useState<ReadonlySet<EditField>>(() => new Set());

  const set = (patch: Partial<FieldValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setChanged((c) => new Set([...c, ...(Object.keys(patch) as EditField[])]));
  };
  const untick = (f: EditField) => {
    setValues((v) => ({ ...v, [f]: blank(f) }));
    setChanged((c) => new Set([...c].filter((x) => x !== f)));
  };

  // A single track: the last save/cover result knows best, a write can fail on a file that looked writable.
  const latest = bulk ? undefined : (update.data ?? uploadCover.data ?? tracks[0]);
  const readOnly = latest ? readOnlyCounts([latest]) : readOnlyCounts(tracks);
  const sharedCover = tracks.every((x) => x.coverArt === tracks[0].coverArt) ? tracks[0].coverArt : undefined;
  const saving = update.isPending || bulkUpdate.isPending;
  const error = update.error ?? bulkUpdate.error;

  const save = () => {
    const edit = buildEdit(values, changed);
    if (!bulk) {
      update.mutate(
        { id: tracks[0].id, edit },
        {
          onSuccess: () => {
            setChanged(new Set());
            useToast.getState().success(t('admin.tracks.saved'));
            onSaved?.();
          },
        },
      );
      return;
    }
    bulkUpdate.mutate(
      { ids: tracks.map((x) => x.id), edit },
      {
        onSuccess: (res) => {
          const parts = [t('admin.tracks.bulkSaved', { count: res.updated })];
          if (res.updated > res.filesWritten) parts.push(t('admin.tracks.bulkCatalogOnly', { count: res.updated - res.filesWritten }));
          if (res.failed) parts.push(t('admin.tracks.bulkFailed', { count: res.failed }));
          useToast.getState()[res.failed ? 'error' : 'success'](parts.join(' · '));
          onSaved?.();
        },
      },
    );
  };

  const changeCover = async () => {
    const asset = await pickImage();
    if (!asset) return;
    const mime = asset.mimeType ?? 'image/jpeg';
    if (bulk) bulkCover.mutate({ ids: tracks.map((x) => x.id), uri: asset.uri, mime }, { onError: (e) => useToast.getState().error(tError(e)) });
    else uploadCover.mutate({ id: tracks[0].id, uri: asset.uri, mime });
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-3">
        <CoverArt coverArt={latest?.coverArt ?? sharedCover} size={64} />
        <View className="flex-1">
          <Button
            title={bulk ? t('admin.tracks.changeCoverAll', { count: tracks.length }) : t('admin.tracks.changeCover')}
            size="sm"
            variant="secondary"
            icon="image-outline"
            loading={uploadCover.isPending || bulkCover.isPending}
            onPress={changeCover}
          />
        </View>
      </View>

      {readOnly.length ? (
        readOnly.map(([reason, count]) => (
          <View key={reason} accessibilityRole="alert" className="flex-row items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3">
            <Ionicon name="lock-closed-outline" size={18} color={colors.danger} />
            <Text className="flex-1 text-xs text-foreground">
              {bulk ? <Text className="font-semibold">{t('admin.tracks.readOnlyCount', { count, total: tracks.length })} </Text> : null}
              {t(`admin.tracks.readOnly.${reason}`)}
            </Text>
          </View>
        ))
      ) : (
        <View className="flex-row items-center gap-2">
          <Ionicon name="document-text-outline" size={16} color={colors.muted} />
          <Text className="flex-1 text-xs text-muted">{t('admin.tracks.writesToFile')}</Text>
        </View>
      )}

      <View className="flex-row flex-wrap gap-x-2">
        {fields.map((f) => {
          const label = t(`admin.tracks.${LABEL[f]}`);
          const ticked = changed.has(f);
          const number = MAX_LEN[f] != null;
          const props = {
            value: values[f],
            onChangeText: (v: string) => set({ [f]: v }),
            maxLength: MAX_LEN[f] ?? 512,
            keyboardType: number ? ('number-pad' as const) : undefined,
            placeholder: initial[f] == null ? t('admin.tracks.multipleValues') : undefined,
            accessibilityLabel: label,
            label: bulk ? undefined : label,
          };
          return (
            // Numbers share a row; text takes the whole width.
            <View key={f} className={number ? 'min-w-[30%] flex-1' : 'w-full'}>
              {bulk ? (
                <Pressable
                  onPress={() => (ticked ? untick(f) : setChanged((c) => new Set([...c, f])))}
                  role="checkbox"
                  aria-checked={ticked}
                  accessibilityLabel={t('admin.tracks.applyField', { field: label })}
                  className="mb-1.5 flex-row items-center gap-1.5 self-start web:hover:brightness-hover active:opacity-60"
                >
                  <Ionicon name={ticked ? 'checkbox' : 'square-outline'} size={16} color={ticked ? colors.primary : colors.muted} />
                  <Text className={`text-sm font-medium ${ticked ? 'text-foreground' : 'text-muted'}`}>{label}</Text>
                </Pressable>
              ) : null}
              {SUGGEST[f] ? (
                <SuggestField
                  {...props}
                  kind={SUGGEST[f]!}
                  // Picking an album brings its album artist along.
                  onPick={(s) => set(f === 'album' && s.detail ? { album: s.value, albumArtist: s.detail } : { [f]: s.value })}
                />
              ) : (
                <Field {...props} />
              )}
              <View className="h-2" />
            </View>
          );
        })}
      </View>

      {error ? <Text className="text-xs text-danger">{t('admin.tracks.saveError')}</Text> : null}
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            title={bulk ? t('admin.tracks.saveCount', { count: tracks.length }) : t('admin.tracks.save')}
            size="sm"
            icon="checkmark"
            loading={saving}
            disabled={changed.size === 0}
            onPress={save}
          />
        </View>
        {actions}
      </View>
    </View>
  );
}

/** Root-mounted sheet (a dialog on desktop) holding the tag editor; opened with useTrackEditor().open(ids). */
export function TrackEditorSheet() {
  const t = useT();
  const colors = useColors();
  const ids = useTrackEditor((s) => s.ids);
  const onSaved = useTrackEditor((s) => s.onSaved);
  const close = useTrackEditor((s) => s.close);
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const q = useAdminTracksById(ids ?? []);
  if (!ids) return null;
  const title = ids.length > 1 ? t('admin.tracks.bulkTitle', { count: ids.length }) : t('admin.tracks.editorTitle');

  return (
    <Modal transparent animationType={wide ? 'fade' : 'slide'} visible onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <Pressable className={wide ? 'flex-1 items-center justify-center bg-black/50 p-6' : 'flex-1 justify-end bg-black/50'} onPress={close}>
          <Pressable
            role="dialog"
            aria-modal
            aria-label={title}
            onPress={(e) => e.stopPropagation()}
            className={wide ? 'max-h-full w-full max-w-xl overflow-hidden rounded-2xl bg-surface shadow-2xl' : 'max-h-[92%] overflow-hidden rounded-t-3xl bg-surface'}
          >
            <View className="flex-row items-center gap-3 border-b border-border px-4 py-3">
              <Text numberOfLines={1} className={`flex-1 ${text.card}`}>{title}</Text>
              <IconButton name="close" size={22} color={colors.muted} onPress={close} accessibilityLabel={t('admin.tracks.cancel')} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="p-4 pb-8">
              {q.isLoading ? (
                <Loading />
              ) : q.isError || !q.data?.length ? (
                <ErrorState message={t('admin.tracks.loadError')} onRetry={q.refetch} />
              ) : (
                <>
                  {q.data.length === 1 && q.data[0].path ? (
                    <Text numberOfLines={1} className="pb-3 text-xs text-muted">{q.data[0].path}</Text>
                  ) : null}
                  <TrackInfoForm
                    key={ids.join()}
                    tracks={q.data}
                    onSaved={() => {
                      onSaved?.();
                      close();
                    }}
                  />
                </>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
