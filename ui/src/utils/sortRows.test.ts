import { nextSort, sortRows } from './sortRows';

describe('nextSort', () => {
  it('flips the same column and starts another ascending', () => {
    expect(nextSort({ key: 'name', desc: false }, 'name')).toEqual({ key: 'name', desc: true });
    expect(nextSort({ key: 'name', desc: true }, 'name')).toEqual({ key: 'name', desc: false });
    expect(nextSort({ key: 'name', desc: true }, 'year')).toEqual({ key: 'year', desc: false });
  });
});

describe('sortRows', () => {
  const rows = [
    { name: 'track 10', n: 3 },
    { name: 'Track 2', n: undefined },
    { name: 'abba', n: 1 },
    { name: '', n: 2 },
  ];
  const value = (r: (typeof rows)[number], key: string) => (key === 'n' ? r.n : r.name);

  it('compares text naturally and case-insensitively, missing last', () => {
    expect(sortRows(rows, { key: 'name', desc: false }, value).map((r) => r.name)).toEqual(['abba', 'Track 2', 'track 10', '']);
  });

  it('reverses, still keeping missing values last', () => {
    expect(sortRows(rows, { key: 'n', desc: true }, value).map((r) => r.n)).toEqual([3, 2, 1, undefined]);
  });

  it('does not touch the input', () => {
    const copy = [...rows];
    sortRows(rows, { key: 'n', desc: false }, value);
    expect(rows).toEqual(copy);
  });
});
