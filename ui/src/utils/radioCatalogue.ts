import { getLocales } from 'expo-localization';
import type { RadioStation } from '../api/immerle/types';
import type { RadioCountries } from '../api/immerleApi';
import { i18n } from '../i18n';
import { continentOf } from './radioCountry';

/** 1,992 or 1 992. */
export const formatCount = (n: number) => n.toLocaleString(i18n.locale);

/** Stands for every country. */
export const WORLD = '*';

/** The stations an admin adds have no country. */
export const stationCountry = (s: RadioStation) => s.country || 'int';

export const GENRES = ['ambient', 'blues', 'classical', 'country', 'culture', 'dance', 'eclectic', 'electronic', 'folk', 'hiphop', 'hits', 'indie', 'jazz', 'kids', 'latin', 'metal', 'news', 'oldies', 'pop', 'reggae', 'religious', 'rnb', 'rock', 'soul', 'sports', 'talk', 'world'];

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

/** The codes of a count, the most common first. */
export const byCount = (counts: Record<string, number>) => Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

/**
 * The countries to suggest: the one of the listener, those that share its language
 * (the ones of its continent first), then the ones with the most stations.
 */
export function suggestedCountries(countries: RadioCountries, home: string, max = 24): string[] {
  const language = countries[home] && byCount(countries[home].languages)[0];
  const speaking = Object.fromEntries(Object.entries(countries).flatMap(([c, { languages }]) => (language && languages[language] ? [[c, languages[language]]] : [])));
  const related = byCount(speaking);
  const near = (c: string) => continentOf(c) === continentOf(home);
  const largest = byCount(Object.fromEntries(Object.entries(countries).map(([c, { count }]) => [c, count])));
  const codes = [...new Set([home, ...[...related.filter(near), ...related.filter((c) => !near(c))].slice(0, 10), ...largest])].filter((c) => c !== 'int' && countries[c]).slice(0, max);
  const at = codes[0] === home ? 1 : 0;
  return [...codes.slice(0, at), WORLD, ...codes.slice(at), ...(countries.int ? ['int'] : [])];
}
