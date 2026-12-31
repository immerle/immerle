import { countryFlag, radioCountryName } from './radioCountry';

test('names and flags cover the countries without a translation', () => {
  expect(radioCountryName('gb')).toBe('United Kingdom');
  expect(radioCountryName('de')).toBe('Germany');
  expect(countryFlag('de')).toBe('🇩🇪');
  expect(countryFlag('int')).toBe('🌍');
});
