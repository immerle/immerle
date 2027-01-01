import { i18n } from '../i18n';

/** Name of a station group. The synced list may hold any ISO 3166-1 alpha-2 code. */
export function radioCountryName(code: string): string {
  const key = `radio.country.${code}`;
  const known = i18n.t(key, { defaultValue: '' });
  if (known) return known;
  const upper = code.toUpperCase();
  try {
    return new Intl.DisplayNames([i18n.locale], { type: 'region' }).of(upper) ?? upper;
  } catch {
    // Not available in every JS engine.
    return upper;
  }
}

/** The emoji flag of an ISO 3166-1 alpha-2 code, or a globe for "int". */
export function countryFlag(code: string): string {
  if (!/^[a-z]{2}$/.test(code)) return '🌍';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 97));
}
