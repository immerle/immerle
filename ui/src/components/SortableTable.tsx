import { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicon } from './Ionicon';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import type { Sort } from '../utils/sortRows';
import type { ViewMode } from '../stores/libraryView';

/** One column of a library list: a fixed width, or a share of what is left. */
export interface Column {
  key: string;
  label: string;
  flex?: number;
  width?: number;
  align?: 'right';
  /** Only on wide screens: narrow ones keep title and artist. */
  wide?: boolean;
  /** False for a column that cannot be sorted (e.g. the cover). */
  sortable?: boolean;
}

export const ROW_CLASS = 'min-h-[44px] flex-row items-center gap-3 px-4 py-1.5 web:hover:bg-surface-alt active:bg-surface-alt';

const visible = (columns: Column[], narrow: boolean) => columns.filter((c) => !(narrow && c.wide));
const box = (c: Column) => (c.width ? { width: c.width } : { flex: c.flex ?? 1 });

/** The header row: each sortable column is a button that sorts by it, then flips. */
export function SortHeader({ columns, sort, onSort, narrow }: { columns: Column[]; sort: Sort; onSort: (key: string) => void; narrow: boolean }) {
  const colors = useColors();
  const t = useT();
  // A narrow screen hides some columns: name the sort when it is one of them.
  const hiddenSort = narrow ? columns.find((c) => c.wide && c.key === sort.key) : undefined;
  return (
    <>
      {hiddenSort ? (
        <View className="items-end px-4 pb-1">
          <Pressable
            onPress={() => onSort(hiddenSort.key)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('library.sortedBy', { column: hiddenSort.label })}
            className="flex-row items-center gap-1 web:hover:brightness-hover active:opacity-60"
          >
            <Text numberOfLines={1} className="text-xs font-semibold text-foreground">{t('library.sortedBy', { column: hiddenSort.label })}</Text>
            <Ionicon name={sort.desc ? 'chevron-down' : 'chevron-up'} size={12} color={colors.foreground} />
          </Pressable>
        </View>
      ) : null}
      <View role="row" className="flex-row items-center gap-3 border-b border-border px-4 pb-2">
        {visible(columns, narrow).map((c) => {
          const active = sort.key === c.key;
          const label = (
            <Text numberOfLines={1} className={`text-xs uppercase tracking-wide ${active ? 'font-semibold text-foreground' : 'text-muted'}`}>
              {c.label}
            </Text>
          );
          return (
            <View key={c.key} role="columnheader" aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : c.sortable === false ? undefined : 'none'} style={box(c)}>
              {c.sortable === false ? (
                label
              ) : (
                <Pressable
                  onPress={() => onSort(c.key)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('library.sortBy', { column: c.label })}
                  accessibilityState={{ selected: active }}
                  className={`flex-row items-center gap-1 web:hover:brightness-hover active:opacity-60 ${c.align === 'right' ? 'justify-end' : ''}`}
                >
                  {label}
                  {active ? <Ionicon name={sort.desc ? 'chevron-down' : 'chevron-up'} size={12} color={colors.foreground} /> : null}
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    </>
  );
}

/** A row's cells, lined up with the header. Text cells are one muted line. */
export function Cells({ columns, narrow, cell }: { columns: Column[]; narrow: boolean; cell: (key: string) => ReactNode }) {
  return (
    <>
      {visible(columns, narrow).map((c) => {
        const content = cell(c.key);
        return (
          <View key={c.key} style={box(c)} className={c.align === 'right' ? 'items-end' : ''}>
            {typeof content === 'string' || typeof content === 'number' ? (
              <Text numberOfLines={1} className="text-sm text-muted" style={c.align === 'right' ? { fontVariant: ['tabular-nums'] } : undefined}>
                {content}
              </Text>
            ) : (
              content
            )}
          </View>
        );
      })}
    </>
  );
}

/** Tiles or rows. */
export function ViewToggle({ mode, onChange }: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  const colors = useColors();
  const t = useT();
  return (
    <View className="flex-row gap-1">
      {(['grid', 'list'] as const).map((m) => (
        <Pressable
          key={m}
          onPress={() => onChange(m)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t(`library.view.${m}`)}
          aria-pressed={mode === m}
          className={`rounded-md p-1.5 web:hover:bg-surface-alt active:opacity-60 ${mode === m ? 'bg-surface-alt' : ''}`}
        >
          <Ionicon name={m === 'grid' ? 'grid-outline' : 'list'} size={18} color={mode === m ? colors.foreground : colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}
