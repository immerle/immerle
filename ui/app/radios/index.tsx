import { ReactNode, useDeferredValue, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, router } from 'expo-router';
import { RadioStation } from '../../src/api/immerle/types';
import { useAuth } from '../../src/auth/store';
import { usePlayer } from '../../src/audio/store';
import { CountryDialog, CountryRow } from '../../src/components/CountryPicker';
import { HeroBackdrop } from '../../src/components/HeroBackdrop';
import { Ionicon } from '../../src/components/Ionicon';
import { ScrollRow } from '../../src/components/ScrollRow';
import { StationTile } from '../../src/components/StationTile';
import { Button, Chip, EmptyState, ErrorState, Field, IconButton, Loading, SectionHeader, Select } from '../../src/components/ui';
import { useLocale, useT } from '../../src/i18n/store';
import { useRadioStations } from '../../src/query/radio';
import { useColors } from '../../src/theme/colors';
import { areaColor } from '../../src/theme/plumage';
import { text } from '../../src/theme/text';
import { heading } from '../../src/utils/heading';
import { buildCatalogue, byFrequency, findStations, formatCount, genreName, homeCountry, suggestedCountries, WORLD } from '../../src/utils/radioCatalogue';
import { languageName, radioCountryName } from '../../src/utils/radioCountry';

const PAGE = 48;
const GAP = 12;
const CONTRIBUTE_URL = 'https://radio.immerle.com/contribute';

/** The stations the user keeps, then the whole catalogue to explore. */
export default function Radios() {
  const t = useT();
  const { width } = useWindowDimensions();
  const wide = width >= 640;
  const insets = useSafeAreaInsets();
  const client = useAuth((s) => s.client);
  const q = useRadioStations();
  const currentId = usePlayer((s) => s.songs[s.index]?.id);

  const stations = q.data;
  const enabled = client?.isFeatureEnabled('internetRadio');
  const countries = useMemo(() => new Set(stations?.map((s) => s.country).filter((c) => c && c !== 'int')).size, [stations]);
  const mine = useMemo(() => (stations ?? []).filter((s) => s.liked).sort((a, b) => (b.likedAt ?? '').localeCompare(a.likedAt ?? '')), [stations]);
  const playing = stations?.find((s) => s.id === currentId);

  let body: ReactNode;
  if (!enabled) body = <EmptyState icon="radio-outline" title={t('radio.unavailableTitle')} subtitle={t('radio.unavailableSubtitle')} />;
  else if (q.isLoading) body = <Loading />;
  else if (q.isError) body = <ErrorState message={t('radio.loadError')} onRetry={q.refetch} />;
  else if (!stations?.length) body = <EmptyState icon="radio-outline" title={t('radio.emptyTitle')} subtitle={t('radio.emptySubtitle')} />;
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
        <Explorer stations={stations} wide={wide} />
      </>
    );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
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
              {stations?.length ? t('radio.catalogue', { stations: formatCount(stations.length), countries }) : t('radio.tabSubtitle')}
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

function Explorer({ stations, wide }: { stations: RadioStation[]; wide: boolean }) {
  const t = useT();
  const colors = useColors();
  const locale = useLocale((s) => s.preference);
  // Names are translated: the locale is part of what the catalogue is built from.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const catalogue = useMemo(() => buildCatalogue(stations), [stations, locale]);
  const [suggested] = useState(() => suggestedCountries(catalogue, homeCountry()));
  const [country, setCountry] = useState(suggested[0]);
  const [picked, setPicked] = useState<string>();
  const [input, setInput] = useState('');
  const [genre, setGenre] = useState('');
  const [language, setLanguage] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [choosing, setChoosing] = useState(false);
  const [gridWidth, setGridWidth] = useState(0);
  const query = useDeferredValue(input.trim());

  const selectCountry = (code: string) => {
    if (!suggested.includes(code)) setPicked(code);
    setCountry(code);
    setInput('');
    setGenre('');
    setLanguage('');
    setShown(PAGE);
    setChoosing(false);
  };

  const found = useMemo(() => findStations(catalogue, query, country), [catalogue, query, country]);
  const genres = useMemo(() => byFrequency(found, (s) => s.genres).slice(0, 14), [found]);
  const languages = useMemo(() => byFrequency(found, (s) => s.languages), [found]);
  // A filter that the new results do not have no longer applies.
  const activeGenre = genres.includes(genre) ? genre : '';
  const activeLanguage = languages.includes(language) ? language : '';
  const results = found.filter((s) => (!activeGenre || s.genres.includes(activeGenre)) && (!activeLanguage || s.languages.includes(activeLanguage)));

  const count = t('radio.stationCount', { count: results.length, formatted: formatCount(results.length) });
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
            onChangeText={(v) => {
              setInput(v);
              setShown(PAGE);
            }}
            autoCorrect={false}
            returnKeyType="search"
            trailing={input ? <IconButton name="close-circle" size={18} color={colors.muted} onPress={() => setInput('')} accessibilityLabel={t('radio.clearSearch')} /> : null}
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
      <CountryRow countries={picked ? [picked, ...suggested] : suggested} counts={catalogue.counts} selected={query ? undefined : country} onSelect={selectCountry} wide={wide} />
      {choosing ? <CountryDialog counts={catalogue.counts} selected={country} onSelect={selectCountry} onClose={() => setChoosing(false)} /> : null}

      {genres.length || languages.length > 1 ? (
        <ScrollRow showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, alignItems: 'center' }}>
          {languages.length > 1 ? (
            <Select
              value={activeLanguage}
              options={[{ value: '', label: t('radio.allLanguages') }, ...languages.map((l) => ({ value: l, label: languageName(l) }))]}
              onChange={(l) => {
                setLanguage(l);
                setShown(PAGE);
              }}
              trigger={(label, open) => <Chip icon="language" label={label} active={!!activeLanguage} onPress={open} />}
            />
          ) : null}
          {genres.map((g) => (
            <Chip
              key={g}
              label={genreName(g)}
              active={g === activeGenre}
              onPress={() => {
                setGenre(g === activeGenre ? '' : g);
                setShown(PAGE);
              }}
            />
          ))}
        </ScrollRow>
      ) : null}

      <View className="px-4 pt-4">
        {results.length ? <Text accessibilityLiveRegion="polite" className={`pb-3 ${text.card}`}>{query ? t('radio.found', { count, query }) : `${place}, ${count}`}</Text> : null}
        <View onLayout={(e) => setGridWidth(e.nativeEvent.layout.width)} className="flex-row flex-wrap" style={{ columnGap: GAP, rowGap: 16 }}>
          {gridWidth ? results.slice(0, shown).map((s) => <StationTile key={s.id} station={s} size={size} showCountry={!!query || country === WORLD} />) : null}
        </View>
        {results.length > shown ? (
          <View className="items-center pt-6">
            <Button title={t('radio.more')} variant="secondary" onPress={() => setShown(shown + PAGE)} />
          </View>
        ) : null}
        {!results.length ? (
          <View className="items-center pb-6">
            <EmptyState icon="search-outline" title={t('radio.nothingFound', { query })} subtitle={t('radio.nothingFoundSubtitle')} />
            <Button title={t('radio.contribute')} variant="secondary" onPress={() => void Linking.openURL(CONTRIBUTE_URL)} />
          </View>
        ) : null}
      </View>
    </>
  );
}
