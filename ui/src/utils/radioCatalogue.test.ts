import type { RadioStation } from '../api/immerle/types';
import { buildCatalogue, findStations, suggestedCountries, WORLD } from './radioCatalogue';

const station = (name: string, country: string, languages: string[] = [], genres: string[] = []) =>
  ({ id: name, name, country, languages, genres }) as unknown as RadioStation;

const catalogue = buildCatalogue([
  station('FIP', 'fr', ['fr'], ['eclectic']),
  station('Nova', 'fr', ['fr'], ['hiphop']),
  station('Musiq3', 'be', ['fr'], ['classical']),
  station('Ashiya', 'jp', ['ja'], ['jazz']),
  station('Medi 1', 'ma', ['fr']),
  station('Chada', 'ma', ['fr']),
  station('Radio Ñandutí', 'py', ['es']),
  station('KEXP', 'us', ['en']),
  station('NPR', 'us', ['en']),
  station('WNYC', 'us', ['en']),
  station('Added by an admin', ''),
]);
const names = (query: string, country = 'fr') => findStations(catalogue, query, country).map((s) => s.name);

test('a country lists its stations, and the world all of them', () => {
  expect(names('')).toEqual(['FIP', 'Nova']);
  expect(names('', 'int')).toEqual(['Added by an admin']);
  expect(names('', WORLD)).toHaveLength(11);
});

test('a search covers every country, by name, country, genre and language', () => {
  expect(names('japan jazz')).toEqual(['Ashiya']);
  expect(names('NANDUTI')).toEqual(['Radio Ñandutí']);
  expect(names('french classical')).toEqual(['Musiq3']);
  expect(names('nothing like it')).toEqual([]);
});

test('suggests home first, then the countries that share its language, neighbors first, then the largest', () => {
  expect(suggestedCountries(catalogue, 'fr')).toEqual(['fr', WORLD, 'be', 'ma', 'us', 'jp', 'py', 'int']);
  expect(suggestedCountries(catalogue, 'aq', 1)).toEqual([WORLD, 'us', 'int']);
});
