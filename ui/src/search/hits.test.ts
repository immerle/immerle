import type { SearchHit } from '../api/immerle/catalog';
import { splitHits } from './hits';

const artist = (id: string): SearchHit => ({ type: 'artist', artist: { id, name: id } });
const song = (id: string): SearchHit => ({ type: 'song', song: { id, title: id } });

test('library hits keep their place, online-only hits come after', () => {
  const local = [artist('a'), song('s')];
  expect(splitHits(local, undefined)).toEqual({ library: local, online: [] });
  // Same id, different type: not a duplicate.
  expect(splitHits(local, [song('remote'), song('s'), artist('a'), artist('s')])).toEqual({
    library: local,
    online: [song('remote'), artist('s')],
  });
});

test('falls back to the full search when the local one failed', () => {
  expect(splitHits(undefined, [song('s')])).toEqual({ library: [song('s')], online: [] });
});
