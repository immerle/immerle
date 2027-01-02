import { suggestedCountries, WORLD } from './radioCatalogue';

const countries = {
  be: { count: 1, languages: { fr: 1 } },
  fr: { count: 2, languages: { fr: 2, en: 1 } },
  int: { count: 1, languages: {} },
  jp: { count: 1, languages: { ja: 1 } },
  ma: { count: 2, languages: { fr: 2 } },
  us: { count: 3, languages: { en: 3 } },
};

test('suggests home first, then the countries that share its language, neighbors first, then the largest', () => {
  expect(suggestedCountries(countries, 'fr')).toEqual(['fr', WORLD, 'be', 'ma', 'us', 'jp', 'int']);
  expect(suggestedCountries(countries, 'aq', 1)).toEqual([WORLD, 'us', 'int']);
});
