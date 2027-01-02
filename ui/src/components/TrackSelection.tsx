import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Song } from '../api/subsonic/types';
import { useAuth } from '../auth/store';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { nextSelection, selectModeOf } from '../utils/selection';
import { Ionicon } from './Ionicon';
import { Button } from './ui';
import { useTrackEditor } from './TrackEditor';

export type TrackSelection = ReturnType<typeof useTrackSelection>;

/**
 * Multi-selection over a track list, for the admin tag editor: Ctrl/Cmd-click
 * toggles a row, Shift-click selects a range, and on touch the menu's "Select"
 * enters a mode where a tap toggles. Esc clears it. Off for non-admins.
 */
export function useTrackSelection(songs: readonly (Song | undefined)[]) {
  const enabled = useAuth((s) => s.client?.has('libraryAdmin') ?? false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [touchMode, setTouchMode] = useState(false);
  const anchor = useRef<number | null>(null);
  // Rows not loaded yet (a long list's other pages) have no id.
  const ids = useMemo(() => songs.map((s) => s?.id), [songs]);
  const active = selected.size > 0 || touchMode;

  const clear = useCallback(() => {
    setSelected(new Set());
    setTouchMode(false);
    anchor.current = null;
  }, []);

  useEffect(() => {
    if (!active || Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      // The editor's own Esc closes the editor, not the selection under it.
      if (e.key === 'Escape' && !useTrackEditor.getState().ids) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, clear]);

  /** Handles a row press when it is a selection click; false lets the row play. */
  const press = useCallback(
    (index: number, event?: unknown) => {
      if (!enabled) return false;
      const mode = selectModeOf(event) ?? (active ? 'toggle' : null);
      if (!mode) return false;
      const next = nextSelection(selected, ids, index, anchor.current, mode);
      anchor.current = next.anchor;
      setSelected(next.selected);
      return true;
    },
    [enabled, active, selected, ids],
  );

  /** Enters selection mode with this row selected (the menu's "Select"). */
  const start = useCallback((index: number) => {
    setTouchMode(true);
    anchor.current = index;
    setSelected(new Set([ids[index]!]));
  }, [ids]);

  /** Every loaded row. */
  const selectAll = useCallback(() => setSelected(new Set(ids.filter((id) => id !== undefined))), [ids]);

  /** The rows to edit from this row's menu: the selection when the row is part of it. */
  const editIds = useCallback((id: string) => (selected.has(id) && selected.size > 1 ? [...selected] : [id]), [selected]);

  return { enabled, active, selected, press, start, selectAll, clear, editIds };
}

/** The checkbox a row shows while a selection is active. */
export function SelectBox({ checked }: { checked: boolean }) {
  const colors = useColors();
  return (
    <View role="checkbox" aria-checked={checked} className="w-6 items-center">
      <Ionicon name={checked ? 'checkbox' : 'square-outline'} size={20} color={checked ? colors.primary : colors.muted} />
    </View>
  );
}

/** "N selected", select all, cancel and edit, above a list with an active selection. */
export function SelectionBar({ selection }: { selection: TrackSelection }) {
  const t = useT();
  const open = useTrackEditor((s) => s.open);
  const count = selection.selected.size;
  if (!selection.active) return null;
  return (
    <View role="toolbar" className="mx-4 mb-2 flex-row flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-alt px-3 py-2">
      <Text accessibilityLiveRegion="polite" className="text-sm font-semibold text-foreground">
        {t('library.selection.count', { count })}
      </Text>
      <Pressable onPress={selection.selectAll} hitSlop={6} accessibilityRole="button" className="web:hover:brightness-hover active:opacity-60">
        <Text className="text-sm text-primary">{t('library.selection.selectAll')}</Text>
      </Pressable>
      <Pressable onPress={selection.clear} hitSlop={6} accessibilityRole="button" className="web:hover:brightness-hover active:opacity-60">
        <Text className="text-sm text-muted">{t('library.selection.cancel')}</Text>
      </Pressable>
      <View className="ml-auto">
        <Button
          title={t('library.selection.edit', { count })}
          size="sm"
          icon="create-outline"
          disabled={count === 0}
          onPress={() => open([...selection.selected], selection.clear)}
        />
      </View>
    </View>
  );
}
