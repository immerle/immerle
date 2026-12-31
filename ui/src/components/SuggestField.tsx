import { useId, useRef, useState } from 'react';
import { Pressable, Role, Text, TextInputProps, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import { useGenres } from '../query/library';
import { useDebounced } from '../query/search';
import { useT } from '../i18n/store';
import { Field } from './ui';

export type SuggestKind = 'artist' | 'album' | 'genre';
/** A suggested value; for an album, detail is its album artist. */
export interface Suggestion {
  value: string;
  detail?: string;
}

const MAX = 10;

/** Existing artists, albums or genres matching q (case-insensitive), from the library search and the genre list. */
export function useSuggestions(kind: SuggestKind, q: string): Suggestion[] {
  const client = useAuth((s) => s.client);
  const genres = useGenres();
  const search = useQuery({
    queryKey: ['suggest', kind, q] as const,
    enabled: !!client && kind !== 'genre' && q.length > 0,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const hits = await client!.search(q, kind === 'album' ? 'album' : 'artist', signal, true);
      const seen = new Set<string>();
      const out: Suggestion[] = [];
      for (const h of hits) {
        const s = h.type === 'artist' ? { value: h.artist.name } : h.type === 'album' ? { value: h.album.name, detail: h.album.artist } : null;
        const key = s && `${s.value}\u0000${'detail' in s ? s.detail : ''}`;
        if (s && key && !seen.has(key)) {
          seen.add(key);
          out.push(s);
        }
      }
      return out.slice(0, MAX);
    },
  });
  if (kind !== 'genre') return q ? (search.data ?? []) : [];
  if (!q) return [];
  const needle = q.toLowerCase();
  return (genres.data ?? [])
    .filter((g) => g.value.toLowerCase().includes(needle))
    .sort((a, b) => Number(!a.value.toLowerCase().startsWith(needle)) - Number(!b.value.toLowerCase().startsWith(needle)))
    .slice(0, MAX)
    .map((g) => ({ value: g.value }));
}

interface SuggestFieldProps extends Omit<TextInputProps, 'value' | 'onChangeText'> {
  kind: SuggestKind;
  label?: string;
  value: string;
  onChangeText: (v: string) => void;
  /** A suggestion was chosen (defaults to setting the text). */
  onPick?: (s: Suggestion) => void;
}

/** A text field suggesting existing values as you type: arrows + Enter + Esc on a keyboard, tap on touch. */
export function SuggestField({ kind, value, onChangeText, onPick, onFocus, onBlur, ...rest }: SuggestFieldProps) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const q = useDebounced(value.trim(), 200);
  const all = useSuggestions(kind, open ? q : '');
  // Nothing to offer once the field already says it.
  const items = all.length === 1 && all[0].value === value ? [] : all;
  const shown = open && items.length > 0;

  const pick = (s: Suggestion) => {
    (onPick ?? ((x: Suggestion) => onChangeText(x.value)))(s);
    setOpen(false);
    setHi(-1);
  };

  return (
    <View>
      <Field
        {...rest}
        value={value}
        onChangeText={(v) => {
          onChangeText(v);
          setOpen(true);
          setHi(-1);
        }}
        onFocus={(e) => {
          clearTimeout(closing.current);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          // Late enough for a tap on a suggestion to land first.
          closing.current = setTimeout(() => setOpen(false), 200);
          onBlur?.(e);
        }}
        onKeyPress={(e) => {
          const key = e.nativeEvent.key;
          if (!shown) return;
          if (key === 'ArrowDown' || key === 'ArrowUp') {
            (e as unknown as { preventDefault?: () => void }).preventDefault?.();
            setHi((i) => (key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1));
          } else if (key === 'Escape') {
            (e as unknown as { stopPropagation?: () => void }).stopPropagation?.();
            setOpen(false);
          }
        }}
        onSubmitEditing={(e) => {
          if (shown && hi >= 0) pick(items[hi]);
          else rest.onSubmitEditing?.(e);
        }}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown && hi >= 0 ? `${listId}-${hi}` : undefined}
      />
      {shown ? (
        // listbox is missing from React Native's roles; react-native-web renders it as is.
        <View id={listId} role={'listbox' as Role} aria-label={t('admin.tracks.suggestions')} className="mt-1 overflow-hidden rounded-xl border border-border bg-surface">
          {items.map((s, i) => (
            <Pressable
              key={`${s.value}\u0000${s.detail ?? ''}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === hi}
              onPress={() => pick(s)}
              className={`flex-row items-baseline gap-2 px-3 py-2.5 web:hover:bg-surface-alt active:bg-surface-alt ${i === hi ? 'bg-surface-alt' : ''}`}
            >
              <Text numberOfLines={1} className="shrink text-sm text-foreground">{s.value}</Text>
              {s.detail ? <Text numberOfLines={1} className="flex-1 text-xs text-muted">{s.detail}</Text> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
