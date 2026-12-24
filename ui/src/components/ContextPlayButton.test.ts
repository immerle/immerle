import type { Song } from '../api/subsonic/types';

jest.mock('../audio/store', () => ({}));
jest.mock('../i18n/store', () => ({}));
jest.mock('./PlayButton', () => ({}));

import { isPlayingFrom } from './ContextPlayButton';

const songs = (...ids: string[]) => ids.map((id) => ({ id, title: id }) as Song);

test('only the list the queue was started from counts as playing', () => {
  const album = songs('a', 'b');
  expect(isPlayingFrom(album, songs('b', 'a', 'autoplay'), 0)).toBe(true); // shuffled, extended
  expect(isPlayingFrom(album, songs('a', 'b', 'autoplay'), 2)).toBe(false); // moved past it
  // A liked track heard from an album does not make the liked list "playing".
  expect(isPlayingFrom(songs('a', 'x', 'y'), album, 0)).toBe(false);
  expect(isPlayingFrom([], [], -1)).toBe(false);
});
