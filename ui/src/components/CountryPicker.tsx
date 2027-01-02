import { useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useColors } from '../theme/colors';
import { INK, plumage } from '../theme/plumage';
import { text } from '../theme/text';
import { useT } from '../i18n/store';
import { flags } from '../utils/flags';
import { heading } from '../utils/heading';
import { fold, formatCount, WORLD } from '../utils/radioCatalogue';
import { CONTINENT_ORDER, continentOf, radioCountryName } from '../utils/radioCountry';
import { Field, IconButton } from './ui';
import { Ionicon } from './Ionicon';
import { ScrollRow } from './ScrollRow';

type Counts = Map<string, number>;

function useCountry(counts: Counts) {
  const t = useT();
  const total = useMemo(() => [...counts.values()].reduce((a, b) => a + b, 0), [counts]);
  return (code: string) => ({
    name: code === WORLD ? t('radio.world') : radioCountryName(code),
    count: code === WORLD ? total : (counts.get(code) ?? 0),
    icon: code === WORLD ? 'globe-outline' : 'radio',
  });
}

/** A row of countries to pick from, each on its flag. */
export function CountryRow({ countries, counts, selected, onSelect, wide }: { countries: string[]; counts: Counts; selected?: string; onSelect: (code: string) => void; wide: boolean }) {
  const t = useT();
  const country = useCountry(counts);
  return (
    // A country picked elsewhere joins at the start: a new key scrolls back to it.
    <ScrollRow key={countries[0]} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingVertical: 4 }}>
      {countries.map((code) => {
        const { name, count, icon } = country(code);
        const on = code === selected;
        return (
          <Pressable
            key={code}
            onPress={() => onSelect(code)}
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${t('radio.stationCount', { count, formatted: formatCount(count) })}`}
            aria-pressed={on}
            className={`group/land rounded-2xl border-2 p-0.5 active:opacity-80 ${on ? 'border-foreground' : 'border-transparent'}`}
          >
            <View className="justify-end overflow-hidden rounded-xl" style={{ width: wide ? 168 : 140, height: wide ? 112 : 96, backgroundColor: plumage.blue }}>
              {flags[code] ? (
                <View style={StyleSheet.absoluteFill} className="transition-transform duration-300 ease-out group-hover/land:scale-105">
                  <Image source={flags[code]} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                </View>
              ) : (
                <View className="absolute right-2.5 top-2">
                  <Ionicon name={icon} size={44} color="#ffffffd9" />
                </View>
              )}
              <LinearGradient colors={[INK + '00', INK + 'b3', INK + 'f0']} locations={[0.18, 0.6, 1]} style={StyleSheet.absoluteFill} />
              {on ? (
                <View className="absolute right-2 top-2 h-6 w-6 items-center justify-center rounded-full bg-white">
                  <Ionicon name="checkmark" size={16} color={INK} />
                </View>
              ) : null}
              <View className="px-3 pb-2">
                <Text numberOfLines={1} className="text-base font-bold tracking-tight text-white">{name}</Text>
                <Text numberOfLines={1} className="text-xs text-white/90">{t('radio.stationCount', { count, formatted: formatCount(count) })}</Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </ScrollRow>
  );
}

/** Every country of the catalogue, by continent, with a search. */
export function CountryDialog({ counts, selected, onSelect, onClose }: { counts: Counts; selected: string; onSelect: (code: string) => void; onClose: () => void }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const wide = width >= 640;
  const [query, setQuery] = useState('');
  const country = useCountry(counts);

  const groups = useMemo(() => {
    const wanted = fold(query.trim());
    const codes = [...counts.keys()]
      .filter((c) => c !== 'int')
      .map((code) => ({ code, name: radioCountryName(code) }))
      .filter((c) => fold(c.name).includes(wanted))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => c.code);
    if (wanted) return [{ key: 'found', title: '', codes }];
    return [
      { key: 'world', title: '', codes: counts.has('int') ? [WORLD, 'int'] : [WORLD] },
      ...CONTINENT_ORDER.map((c) => ({ key: c, title: t(`radio.continents.${c}`), codes: codes.filter((x) => continentOf(x) === c) })).filter((g) => g.codes.length),
    ];
  }, [counts, query, t]);

  return (
    <Modal transparent visible animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <Pressable className={`flex-1 items-center bg-black/60 ${wide ? 'justify-center' : 'justify-end'}`} onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`w-full overflow-hidden border border-border bg-surface ${wide ? 'rounded-2xl' : 'rounded-t-3xl'}`}
          style={{ maxWidth: 720, height: wide ? Math.min(640, height * 0.86) : height * 0.88 }}
        >
          <View className="flex-row items-center gap-2 p-4">
            <View className="flex-1">
              <Field icon="search" placeholder={t('radio.searchCountry')} value={query} onChangeText={setQuery} autoFocus={wide} autoCorrect={false} />
            </View>
            <IconButton name="close" onPress={onClose} accessibilityLabel={t('radio.close')} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16 + insets.bottom }}>
            {groups.map((g) => (
              <View key={g.key}>
                {g.title ? <Text {...heading(3)} className={`px-2 pb-1 pt-4 ${text.card}`}>{g.title}</Text> : null}
                <View className="flex-row flex-wrap">
                  {g.codes.map((code) => (
                    <CountryLine key={code} code={code} {...country(code)} width={wide ? '33.33%' : '100%'} selected={code === selected} onPress={() => onSelect(code)} />
                  ))}
                </View>
              </View>
            ))}
            {!groups[0]?.codes.length ? <Text className="px-2 py-4 text-sm text-muted">{t('radio.noCountry')}</Text> : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function CountryLine({ code, name, count, icon, width, selected, onPress }: { code: string; name: string; count: number; icon: string; width: '33.33%' | '100%'; selected: boolean; onPress: () => void }) {
  const t = useT();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${t('radio.stationCount', { count, formatted: formatCount(count) })}`}
      aria-pressed={selected}
      style={{ width, minHeight: 44 }}
      className={`flex-row items-center gap-2.5 rounded-lg px-2 web:hover:bg-surface-alt active:bg-surface-alt ${selected ? 'bg-surface-alt' : ''}`}
    >
      {flags[code] ? (
        <Image source={flags[code]} style={{ width: 32, height: 24, borderRadius: 4 }} />
      ) : (
        <View className="w-8 items-center">
          <Ionicon name={icon} size={22} color={colors.foreground} />
        </View>
      )}
      <Text numberOfLines={1} className="flex-1 text-sm font-semibold text-foreground">{name}</Text>
      <Text className="text-sm text-muted">{formatCount(count)}</Text>
    </Pressable>
  );
}
