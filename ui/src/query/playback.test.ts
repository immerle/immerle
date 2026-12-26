jest.mock('../audio/store', () => ({}));
jest.mock('../auth/store', () => ({}));
jest.mock('../stores/toast', () => ({}));
jest.mock('../i18n', () => ({}));

import { isQueueFrom } from './playback';

const queue = (over = {}) => ({ songs: [{ albumId: 'a' }, { albumId: 'b' }], index: 0, playlistId: null, ...over });

describe('isQueueFrom', () => {
  it('follows the album of the current track', () => {
    expect(isQueueFrom('album', 'a', queue())).toBe(true);
    expect(isQueueFrom('album', 'b', queue())).toBe(false);
  });

  it('does not credit an album for a track played from a playlist', () => {
    expect(isQueueFrom('album', 'a', queue({ playlistId: 'p' }))).toBe(false);
    expect(isQueueFrom('playlist', 'p', queue({ playlistId: 'p' }))).toBe(true);
  });

  it('is false when nothing is loaded', () => {
    expect(isQueueFrom('album', 'a', queue({ songs: [], index: -1 }))).toBe(false);
    expect(isQueueFrom('playlist', 'p', queue({ songs: [], index: -1, playlistId: 'p' }))).toBe(false);
  });
});
