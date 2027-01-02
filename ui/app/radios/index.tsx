import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, router } from 'expo-router';
import type { RadioCountries } from '../../src/api/immerleApi';
import { useAuth } from '../../src/auth/store';
import { usePlayer } from '../../src/audio/store';
import { CountryDialog, CountryRow } from '../../src/components/CountryPicker';
import { HeroBackdrop } from '../../src/components/HeroBackdrop';
import { Ionicon } from '../../src/components/Ionicon';
import { ScrollRow } from '../../src/components/ScrollRow';
import { StationTile } from '../../src/components/StationTile';
import { Button, Chip, EmptyState, ErrorState, Field, IconButton, Loading, SectionHeader, Select } from '../../src/components/ui';
import { useT } from '../../src/i18n/store';
import { useRadioCountries, useRadioSearch, useRadioStation, useRadioStations } from '../../src/query/radio';
import { useDebounced } from '../../src/query/search';
import { useColors } from '../../src/theme/colors';
import { areaColor } from '../../src/theme/plumage';
import { text } from '../../src/theme/text';
import { heading } from '../../src/utils/heading';
import { byCount, formatCount, genreName, homeCountry, suggestedCountries, WORLD } from '../../src/utils/radioCatalogue';
import { languageName, radioCountryName } from '../../src/utils/radioCountry';

const GAP = 12;
const CONTRIBUTE_URL = 'https://radio.immerle.com/contribute';

/** How far from the end of the page the next stations are asked for. */
const AHEAD = 900;

/** The stations the user keeps, then the whole catalogue to explore. */
export default function Radios() {
  const t = useT();
  const { width } = useWindowDimensions();
  const wide = width >= 640;
  const insets = useSafeAreaInsets();
  const client = useAuth((s) => s.client);
  const q = useRadioStations();
  const stations = q.data?.stations;
  const catalogue = !!q.data?.catalogue;
  const enabled = client?.isFeatureEnabled('internetRadio');
  const countries = useRadioCountries(catalogue);
  const counts = useMemo(() => new Map(Object.entries(countries.data ?? {}).map(([c, { count }]) => [c, count])), [countries.data]);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const mine = useMemo(() => (stations ?? []).filter((s) => s.liked).sort((a, b) => (b.likedAt ?? '').localeCompare(a.likedAt ?? '')), [stations]);
  const others = useMemo(() => (stations ?? []).filter((s) => !s.liked), [stations]);
  const playing = useRadioStation(usePlayer((s) => s.songs[s.index]?.id) ?? '');
  const loadMore = useRef<() => void>(undefined);
  const setLoadMore = useCallback((more: () => void) => {
    loadMore.current = more;
  }, []);

  let body: ReactNode;
  if (!enabled) body = <EmptyState icon="radio-outline" title={t('radio.unavailableTitle')} subtitle={t('radio.unavailableSubtitle')} />;
  else if (q.isLoading) body = <Loading />;
  else if (q.isError) body = <ErrorState message={t('radio.loadError')} onRetry={q.refetch} />;
  else if (!stations?.length && !catalogue) body = <EmptyState icon="radio-outline" title={t('radio.emptyTitle')} subtitle={t('radio.emptySubtitle')} />;
  else
    body = (
      <>
        <SectionHeader title={t('radio.mine')} />
        {mine.length ? (
          <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: GAP, paddingHorizontal: 16 }}>
            {mine.map((s) => (
              <StationTile key={s.id} station={s} size={wide ? 150 : 138} showCountry />
            ))}
          </ScrollRow>
        ) : (
          <KeepHint />
        )}
        {others.length ? (
          <>
            <SectionHeader title={t('radio.others')} />
            <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: GAP, paddingHorizontal: 16 }}>
              {others.map((s) => (
                <StationTile key={s.id} station={s} size={wide ? 150 : 138} showCountry />
              ))}
            </ScrollRow>
          </>
        ) : null}
        {!catalogue ? null : countries.data ? (
          <Explorer countries={countries.data} counts={counts} wide={wide} onMoreChange={setLoadMore} />
        ) : countries.isError ? (
          <ErrorState message={t('radio.catalogueError')} onRetry={countries.refetch} />
        ) : (
          <Loading />
        )}
      </>
    );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled" scrollEventThrottle={100} onScroll={({ nativeEvent: e }) => {
        if (e.contentOffset.y + e.layoutMeasurement.height > e.contentSize.height - AHEAD) loadMore.current?.();
      }}>
        <HeroBackdrop url={playing?.hasCover && client ? client.radioCoverUrl(playing.id) : undefined} tint={areaColor.radio} height={wide ? 170 : 130 + insets.top}>
          {!wide ? (
            <View className="absolute left-4 z-10" style={{ top: insets.top + 8 }}>
              <IconButton name="chevron-back" size={24} color="#fff" onPress={() => router.back()} accessibilityLabel={t('components.admin.back')} />
            </View>
          ) : null}
          <View className="px-4 pb-3">
            <Text {...heading(1)} numberOfLines={1} className={wide ? text.heroWide : text.hero}>
              {t('radio.title')}
            </Text>
            <Text className="pt-1 text-sm text-white/90">
              {total ? t('radio.catalogue', { stations: formatCount(total), countries: counts.size - (counts.has('int') ? 1 : 0) }) : t('radio.tabSubtitle')}
            </Text>
          </View>
        </HeroBackdrop>
        {body}
      </ScrollView>
    </>
  );
}

function KeepHint() {
  const t = useT();
  return (
    <View className="mx-4 flex-row items-center gap-4 rounded-xl border border-dashed border-muted/50 px-5 py-5">
      <Ionicon name="heart-outline" size={34} color={areaColor.radio} />
      <View className="flex-1">
        <Text className={text.card}>{t('radio.mineEmptyTitle')}</Text>
        <Text className="text-sm text-muted">{t('radio.mineEmptySubtitle')}</Text>
      </View>
    </View>
  );
}

function Explorer({ countries, counts, wide, onMoreChange }: { countries: RadioCountries; counts: Map<string, number>; wide: boolean; onMoreChange: (more: () => void) => void }) {
  const t = useT();
  const colors = useColors();
  const [suggested] = useState(() => suggestedCountries(countries, homeCountry()));
  const [country, setCountry] = useState(suggested[0]);
  const [picked, setPicked] = useState<string>();
  const [input, setInput] = useState('');
  const [genre, setGenre] = useState('');
  const [language, setLanguage] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [gridWidth, setGridWidth] = useState(0);
  const query = useDebounced(input.trim());

  // A filter belongs to the results it was picked from.
  const resetFilters = () => {
    setGenre('');
    setLanguage('');
  };
  const type = (v: string) => {
    setInput(v);
    resetFilters();
  };
  const selectCountry = (code: string) => {
    if (!suggested.includes(code)) setPicked(code);
    setCountry(code);
    type('');
    setChoosing(false);
  };

  // A search covers the whole catalogue.
  const q = useRadioSearch({ q: query, country: query || country === WORLD ? '' : country, genre, language });
  const first = q.data?.pages[0];
  const results = useMemo(() => [...new Map(q.data?.pages.flatMap((p) => p.stations).map((s) => [s.id, s])).values()], [q.data]);
  const genres = byCount(first?.genres ?? {}).slice(0, 14);
  const languages = byCount(first?.languages ?? {});
  const more = () => {
    if (q.hasNextPage && !q.isFetching && !q.isError) void q.fetchNextPage();
  };
  // The page scrolls, and knows when more stations are needed.
  useEffect(() => onMoreChange(more));

  // While the next list loads, the previous one is still there: its total is not.
  const count = q.isPlaceholderData ? '…' : t('radio.stationCount', { count: first?.total ?? 0, formatted: formatCount(first?.total ?? 0) });
  const place = country === WORLD ? t('radio.world') : radioCountryName(country);
  const columns = Math.max(2, Math.floor((gridWidth + GAP) / (150 + GAP)));
  const size = Math.floor((gridWidth - GAP * (columns - 1)) / columns);

  return (
    <>
      <View className={`gap-3 px-4 pb-4 pt-8 ${wide ? 'flex-row items-center justify-between' : ''}`}>
        <Text {...heading(2)} className={text.section}>{t('radio.explore')}</Text>
        <View style={wide ? { width: 420, maxWidth: '60%' } : undefined}>
          <Field
            icon="search"
            placeholder={t('radio.search')}
            value={input}
            onChangeText={type}
            autoCorrect={false}
            returnKeyType="search"
            trailing={input ? <IconButton name="close-circle" size={18} color={colors.muted} onPress={() => type('')} accessibilityLabel={t('radio.clearSearch')} /> : null}
          />
        </View>
      </View>

      <View className="flex-row items-center justify-between px-4 pb-1">
        <Text {...heading(3)} className={text.card}>{t('radio.pickCountry')}</Text>
        <Pressable onPress={() => setChoosing(true)} accessibilityRole="button" className="flex-row items-center gap-1 py-2 web:hover:opacity-80 active:opacity-70">
          <Text className="text-sm font-semibold text-foreground">{t('radio.allCountries')}</Text>
          <Ionicon name="chevron-forward" size={16} color={colors.foreground} />
        </Pressable>
      </View>
      <CountryRow countries={picked ? [picked, ...suggested] : suggested} counts={counts} selected={query ? undefined : country} onSelect={selectCountry} wide={wide} />
      {choosing ? <CountryDialog counts={counts} selected={country} onSelect={selectCountry} onClose={() => setChoosing(false)} /> : null}

      {genres.length || languages.length > 1 ? (
        <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, alignItems: 'center' }}>
          {languages.length > 1 ? (
            <Select
              value={language}
              options={[{ value: '', label: t('radio.allLanguages') }, ...languages.map((l) => ({ value: l, label: languageName(l) }))]}
              onChange={setLanguage}
              trigger={(label, open) => <Chip icon="language" label={label} active={!!language} onPress={open} />}
            />
          ) : null}
          {genres.map((g) => (
            <Chip
              key={g}
              label={genreName(g)}
              active={g === genre}
              onPress={() => setGenre(g === genre ? '' : g)}
            />
          ))}
        </ScrollRow>
      ) : null}

      <View className="px-4 pt-4">
        {results.length ? <Text accessibilityLiveRegion="polite" className={`pb-3 ${text.card}`}>{query ? t('radio.found', { count, query }) : `${place}, ${count}`}</Text> : null}
        <View onLayout={(e) => setGridWidth(e.nativeEvent.layout.width)} className={`flex-row flex-wrap ${q.isPlaceholderData ? 'opacity-50' : ''}`} style={{ columnGap: GAP, rowGap: 16 }}>
          {gridWidth ? results.map((s) => <StationTile key={s.id} station={s} size={size} showCountry={!!query || country === WORLD} />) : null}
        </View>
        {q.isError ? (
          <ErrorState message={t('radio.catalogueError')} onRetry={() => void (results.length ? q.fetchNextPage() : q.refetch())} />
        ) : q.isFetchingNextPage ? (
          <ActivityIndicator className="pt-6" color={colors.muted} />
        ) : q.hasNextPage ? (
          <View className="items-center pt-6">
            <Button title={t('radio.more')} variant="secondary" onPress={more} />
          </View>
        ) : null}
        {q.isLoading ? <Loading /> : null}
        {q.isSuccess && !results.length ? (
          <View className="items-center pb-6">
            <EmptyState icon="search-outline" title={query ? t('radio.nothingFound', { query }) : t('radio.emptyTitle')} subtitle={t('radio.nothingFoundSubtitle')} />
            <Button title={t('radio.contribute')} variant="secondary" onPress={() => void Linking.openURL(CONTRIBUTE_URL)} />
          </View>
        ) : null}
      </View>
    </>
  );
}
