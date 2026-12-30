import { chunk } from './chunk';

describe('chunk', () => {
  it('keeps the order and the remainder', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('returns nothing for an empty list', () => {
    expect(chunk([], 4)).toEqual([]);
  });
});
