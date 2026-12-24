import { ImmerleApiError } from '../api/immerle/types';
import { i18n, tError } from './index';

describe('tError', () => {
  it('translates an API code and interpolates server params', () => {
    const err = new ImmerleApiError(404, 'user not found', 'user_not_found', { username: 'bob' });
    expect(tError(err)).toContain('bob');
  });

  it('falls back to the server message for an unknown code', () => {
    const err = new ImmerleApiError(500, 'boom', 'totally_unknown_code');
    expect(tError(err)).toBe('boom');
  });

  it('handles plain errors and non-errors', () => {
    expect(tError(new Error('not_found'))).not.toBe('not_found'); // resolved to a known key
    expect(tError(null)).toBeTruthy();
  });
});

describe('plurals', () => {
  afterEach(() => { i18n.locale = 'en'; });

  it('follows each language, preformatted counts included', () => {
    const songs = (count: number | string) => i18n.t('home.playlists.trackCount', { count: count as number });
    i18n.locale = 'en';
    expect([songs(0), songs('1'), songs(2)]).toEqual(['0 tracks', '1 track', '2 tracks']);
    i18n.locale = 'fr';
    expect([songs(0), songs('1'), songs(2), songs('1.2k')]).toEqual(['0 titre', '1 titre', '2 titres', '1.2k titres']);
  });
});
