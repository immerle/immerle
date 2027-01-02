import { codeNames } from './codeNames';
import { flags } from './flags';
import { continentOf, languageName, radioCountryName } from './radioCountry';

test('names countries, languages and continents', () => {
  expect(radioCountryName('gb')).toBe('United Kingdom');
  expect(radioCountryName('int')).toBe('International');
  expect(radioCountryName('zz')).toBe('ZZ');
  expect(languageName('ja')).toBe('Japanese');
  expect(continentOf('jp')).toBe('asia');
  expect(continentOf('br')).toBe('americas');
});

test('every flag has a name in each language', () => {
  for (const { countries } of Object.values(codeNames)) expect(Object.keys(countries)).toEqual(Object.keys(flags));
});
