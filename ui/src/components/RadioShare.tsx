import { ReactNode, useMemo, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { RadioCountries } from '../api/immerleApi';
import { RadioStation } from '../api/immerle/types';
import { useAuth } from '../auth/store';
import { useT } from '../i18n/store';
import { useRadioCountries, useRadioImportPreview, useRadioSearch, useRadioShare } from '../query/radio';
import { useDebounced } from '../query/search';
import { useToast } from '../stores/toast';
import { useColors } from '../theme/colors';
import { text } from '../theme/text';
import { confirm } from '../utils/confirm';
import { flags } from '../utils/flags';
import { byCount, formatCount, GENRES, genreName, homeCountry, stationCountry, WORLD } from '../utils/radioCatalogue';
import { languageName, radioCountryName } from '../utils/radioCountry';
import { CardTitle } from './AdminUI';
import { CountryDialog } from './CountryPicker';
import { Ionicon } from './Ionicon';
import { StationCover } from './StationCover';
import { Button, Card, Chip, Field, IconButton, Select } from './ui';

const TOPS = [10, 20, 50];
/** The most countries the server takes at once. */
const MAX_COUNTRIES = 50;
/** Past it, apps that show one flat list become hard to use. */
const LONG_LIST = 100;

const byName = (name: (code: string) => string) => (a: string, b: string) => name(a).localeCompare(name(b));

/** Admin: the stations of the catalogue that every user gets. */
export function RadioShare({ shared }: { shared: RadioStation[] }) {
  const countries = useRadioCountries(true);
  return (
    <>
      {countries.data ? <ImportCard countries={countries.data} shared={shared.length} /> : null}
      <PickCard shared={shared} />
      {shared.length ? <SharedList shared={shared} /> : null}
    </>
  );
}

function ImportCard({ countries, shared }: { countries: RadioCountries; shared: number }) {
  const t = useT();
  const { add } = useRadioShare();
  const counts = useMemo(() => new Map(Object.entries(countries).map(([c, { count }]) => [c, count])), [countries]);
  const [picked, setPicked] = useState(() => [homeCountry()].filter((c) => countries[c]));
  const [top, setTop] = useState(20);
  const [genre, setGenre] = useState('');
  const [language, setLanguage] = useState('');
  const [choosing, setChoosing] = useState(false);
  const what = { countries: picked, top, genre, language };
  const preview = useRadioImportPreview(what);

  const languages = useMemo(() => {
    const spoken = new Set((picked.length ? picked : Object.keys(countries)).flatMap((c) => byCount(countries[c].languages)));
    return [...spoken].sort(byName(languageName));
  }, [picked, countries]);
  const pick = (codes: string[]) => {
    setPicked(codes);
    setLanguage('');
  };
  const added = preview.data?.added ?? 0;
  const number = (n: number) => t('radio.stationCount', { count: n, formatted: formatCount(n) });
  const save = () =>
    add.mutate(what, {
      onSuccess: (r) => useToast.getState().show(t('radio.share.added', { stations: number(r.added) }), 'success'),
      onError: () => useToast.getState().show(t(shared + added > 500 ? 'radio.share.tooMany' : 'radio.catalogueError'), 'error'),
    });

  return (
    <Card className="gap-4">
      <View className="gap-1">
        <CardTitle icon="download-outline" title={t('radio.share.title')} />
        <Text className="text-sm text-muted">{t('radio.share.subtitle')}</Text>
      </View>

      <View className="gap-2">
        <Text className={text.card}>{t('radio.share.countries')}</Text>
        <View className="flex-row flex-wrap gap-2">
          {picked.length ? (
            picked.map((c) => (
              <Pressable
                key={c}
                onPress={() => pick(picked.filter((x) => x !== c))}
                accessibilityRole="button"
                accessibilityLabel={t('radio.share.removeCountry', { country: radioCountryName(c) })}
                className="flex-row items-center gap-2 rounded-full bg-surface-alt px-3 py-2 web:hover:brightness-hover active:opacity-80"
              >
                {flags[c] ? <Image source={flags[c]} style={{ width: 20, height: 15, borderRadius: 3 }} /> : null}
                <Text className="text-sm font-semibold text-foreground">{radioCountryName(c)}</Text>
                <Close />
              </Pressable>
            ))
          ) : (
            <Chip icon="globe-outline" label={t('radio.world')} active />
          )}
          {picked.length < MAX_COUNTRIES ? <Chip icon="add" label={t('radio.share.addCountry')} onPress={() => setChoosing(true)} /> : null}
        </View>
      </View>

      <View className="gap-2">
        <Text className={text.card}>{t(picked.length ? 'radio.share.topEach' : 'radio.share.top')}</Text>
        <View className="flex-row flex-wrap gap-2">
          {TOPS.map((n) => (
            <Chip key={n} label={t('radio.share.topN', { n })} active={n === top} onPress={() => setTop(n)} />
          ))}
        </View>
      </View>

      <View className="flex-row flex-wrap gap-2">
        <Select
          value={genre}
          options={[{ value: '', label: t('radio.share.allGenres') }, ...[...GENRES].sort(byName(genreName)).map((g) => ({ value: g, label: genreName(g) }))]}
          onChange={setGenre}
          trigger={(label, open) => <Chip icon="musical-notes" label={label} active={!!genre} onPress={open} />}
        />
        <Select
          value={language}
          options={[{ value: '', label: t('radio.allLanguages') }, ...languages.map((l) => ({ value: l, label: languageName(l) }))]}
          onChange={setLanguage}
          trigger={(label, open) => <Chip icon="language" label={label} active={!!language} onPress={open} />}
        />
      </View>

      {shared + added > LONG_LIST ? <Text className="text-sm text-muted">{t('radio.share.long', { total: number(shared + added) })}</Text> : null}
      {preview.isError ? <Text className="text-sm text-danger">{t('radio.catalogueError')}</Text> : null}
      <Button
        title={preview.data && !added ? t('radio.share.nothing') : t('radio.share.add', { stations: number(added) })}
        icon="add"
        disabled={!added || preview.isPlaceholderData || preview.isError}
        loading={add.isPending || preview.isLoading}
        onPress={save}
      />

      {choosing ? (
        <CountryDialog
          counts={counts}
          selected=""
          onSelect={(c) => {
            pick(c === WORLD ? [] : [...new Set([...picked, c])]);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </Card>
  );
}

function Close() {
  const colors = useColors();
  return <Ionicon name="close" size={15} color={colors.muted} />;
}

/** Add one station, found by name. */
function PickCard({ shared }: { shared: RadioStation[] }) {
  const t = useT();
  const colors = useColors();
  const { add } = useRadioShare();
  const [input, setInput] = useState('');
  const query = useDebounced(input.trim());
  return (
    <Card className="gap-3">
      <CardTitle icon="search" title={t('radio.share.pick')} />
      <Field icon="search" placeholder={t('radio.search')} value={input} onChangeText={setInput} autoCorrect={false} />
      {query ? (
        <Found
          query={query}
          action={(s) =>
            shared.some((x) => x.id === s.id) ? (
              <View className="h-11 w-11 items-center justify-center" accessible accessibilityLabel={t('radio.share.already')}>
                <Ionicon name="checkmark" size={20} color={colors.primary} />
              </View>
            ) : (
              <IconButton name="add" color={colors.foreground} onPress={() => add.mutate({ ids: [s.id] })} accessibilityLabel={t('radio.share.addOne', { name: s.name })} />
            )
          }
        />
      ) : null}
    </Card>
  );
}

function Found({ query, action }: { query: string; action: (s: RadioStation) => ReactNode }) {
  const t = useT();
  const q = useRadioSearch({ q: query, country: '', genre: '', language: '' });
  const found = q.data?.pages[0].stations.slice(0, 8) ?? [];
  if (q.isError) return <Text className="text-sm text-danger">{t('radio.catalogueError')}</Text>;
  if (q.isSuccess && !found.length) return <Text className="text-sm text-muted">{t('radio.nothingFound', { query })}</Text>;
  return (
    <View>
      {found.map((s) => (
        <StationLine key={s.id} station={s} subtitle={radioCountryName(stationCountry(s))}>
          {action(s)}
        </StationLine>
      ))}
    </View>
  );
}

function StationLine({ station, subtitle, children }: { station: RadioStation; subtitle?: string; children: ReactNode }) {
  const client = useAuth((s) => s.client);
  return (
    <View className="flex-row items-center gap-3 py-1">
      <StationCover uri={station.hasCover && client ? client.radioCoverUrl(station.id) : undefined} size={40} rounded={10} light={station.coverLight} />
      <View className="flex-1">
        <Text numberOfLines={1} className="text-sm font-semibold text-foreground">{station.name}</Text>
        {subtitle ? <Text numberOfLines={1} className="text-xs text-muted">{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** What was added, by country: a country opens on its stations. */
function SharedList({ shared }: { shared: RadioStation[] }) {
  const t = useT();
  const colors = useColors();
  const { takeBack } = useRadioShare();
  const [open, setOpen] = useState('');
  const groups = useMemo(() => {
    const all = new Map<string, RadioStation[]>();
    for (const s of shared) all.set(stationCountry(s), [...(all.get(stationCountry(s)) ?? []), s]);
    return [...all].sort(([a], [b]) => byName(radioCountryName)(a, b));
  }, [shared]);
  const number = (n: number) => t('radio.stationCount', { count: n, formatted: formatCount(n) });
  const remove = (stations: RadioStation[], place: string) =>
    confirm({
      title: t('radio.share.removeTitle', { stations: number(stations.length) }),
      message: t('radio.share.removeMessage', { place }),
      confirmLabel: t('radio.share.remove'),
      onConfirm: () => takeBack.mutate(stations.map((s) => s.id)),
    });

  return (
    <Card className="gap-2">
      <CardTitle
        icon="people-outline"
        title={t('radio.share.list', { stations: number(shared.length) })}
        trailing={<Button title={t('radio.share.removeAll')} variant="secondary" onPress={() => remove(shared, t('radio.world'))} />}
      />
      {groups.map(([code, stations]) => (
        <View key={code}>
          <View className="flex-row items-center">
            <Pressable
              onPress={() => setOpen(open === code ? '' : code)}
              accessibilityRole="button"
              aria-expanded={open === code}
              className="min-h-11 flex-1 flex-row items-center gap-3 rounded-lg px-1 web:hover:bg-surface-alt active:bg-surface-alt"
            >
              <Ionicon name={open === code ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.muted} />
              {flags[code] ? <Image source={flags[code]} style={{ width: 28, height: 21, borderRadius: 4 }} /> : null}
              <Text numberOfLines={1} className="flex-1 text-sm font-semibold text-foreground">{radioCountryName(code)}</Text>
              <Text className="text-sm text-muted">{number(stations.length)}</Text>
            </Pressable>
            <IconButton name="trash-outline" color={colors.danger} onPress={() => remove(stations, radioCountryName(code))} accessibilityLabel={t('radio.share.removeCountry', { country: radioCountryName(code) })} />
          </View>
          {open === code ? (
            <View className="pl-7">
              {stations.map((s) => (
                <StationLine key={s.id} station={s} subtitle={s.genres.map(genreName).join(', ')}>
                  <IconButton name="close" color={colors.muted} onPress={() => takeBack.mutate([s.id])} accessibilityLabel={t('radio.share.removeOne', { name: s.name })} />
                </StationLine>
              ))}
            </View>
          ) : null}
        </View>
      ))}
    </Card>
  );
}
