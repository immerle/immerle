import { getLocales } from 'expo-localization';
import type { RadioStation } from '../api/immerle/types';
import { i18n } from '../i18n';
import { continentOf, languageName, radioCountryName } from './radioCountry';

/** 1,992 or 1 992. */
export const formatCount = (n: number) => n.toLocaleString(i18n.locale);

/** Stands for every country. */
export const WORLD = '*';

/** The stations an admin adds have no country. */
export const stationCountry = (s: RadioStation) => s.country || 'int';

export const genreName = (genre: string) => i18n.t(`radio.genres.${genre}`, { defaultValue: genre });

/** Without case or accents. */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** The country of the device, or the main one of its language: a browser may only tell "fr". */
export function homeCountry(): string {
  const locale = getLocales()[0];
  if (locale?.regionCode) return locale.regionCode.toLowerCase();
  try {
    return new Intl.Locale(locale?.languageCode ?? 'en').maximize().region?.toLowerCase() ?? 'us';
  } catch {
    return locale?.languageCode === 'fr' ? 'fr' : 'us';
  }
}

export interface Catalogue {
  stations: RadioStation[];
  /** What a search looks at, per station id. */
  searchText: Map<string, string>;
  /** Number of stations per country. */
  counts: Map<string, number>;
}

/** Call it again when the language of the app changes: people search with translated names. */
export function buildCatalogue(stations: RadioStation[]): Catalogue {
  const counts = new Map<string, number>();
  const searchText = new Map<string, string>();
  for (const s of stations) {
    const country = stationCountry(s);
    counts.set(country, (counts.get(country) ?? 0) + 1);
    searchText.set(s.id, fold([s.name, radioCountryName(country), ...s.genres.map(genreName), ...s.languages.map(languageName)].join(' ')));
  }
  return { stations, searchText, counts };
}

/** A search covers the whole catalogue; without one, the stations of the country. */
export function findStations({ stations, searchText }: Catalogue, query: string, country: string): RadioStation[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length) return stations.filter((s) => words.every((w) => searchText.get(s.id)?.includes(w)));
  return country === WORLD ? stations : stations.filter((s) => stationCountry(s) === country);
}

/** The values found in the stations, the most common first. */
export function byFrequency(stations: RadioStation[], values: (s: RadioStation) => string[]): string[] {
  const counts = new Map<string, number>();
  for (const s of stations) for (const v of values(s)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
}

/**
 * The countries to suggest: the one of the listener, those that share its language
 * (the ones of its continent first), then the ones with the most stations.
 */
export function suggestedCountries({ stations, counts }: Catalogue, home: string, max = 24): string[] {
  const language = byFrequency(stations.filter((s) => stationCountry(s) === home), (s) => s.languages)[0];
  const related = language ? byFrequency(stations.filter((s) => s.languages.includes(language)), (s) => [stationCountry(s)]) : [];
  const near = (c: string) => continentOf(c) === continentOf(home);
  const largest = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const countries = [...new Set([home, ...[...related.filter(near), ...related.filter((c) => !near(c))].slice(0, 10), ...largest])].filter((c) => c !== 'int' && counts.has(c)).slice(0, max);
  const at = countries[0] === home ? 1 : 0;
  return [...countries.slice(0, at), WORLD, ...countries.slice(at), ...(counts.has('int') ? ['int'] : [])];
}
