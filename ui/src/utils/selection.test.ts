import { nextSelection, selectModeOf } from './selection';

const ids = ['a', 'b', 'c', 'd', 'e'];

describe('nextSelection', () => {
  it('toggles one row and remembers it as the anchor', () => {
    const one = nextSelection(new Set(), ids, 1, null, 'toggle');
    expect([...one.selected]).toEqual(['b']);
    expect(one.anchor).toBe(1);
    expect([...nextSelection(one.selected, ids, 1, one.anchor, 'toggle').selected]).toEqual([]);
  });

  it('selects the range from the anchor, either way, replacing the selection', () => {
    expect([...nextSelection(new Set(['e']), ids, 3, 1, 'range').selected]).toEqual(['b', 'c', 'd']);
    const back = nextSelection(new Set(), ids, 0, 2, 'range');
    expect([...back.selected]).toEqual(['a', 'b', 'c']);
    expect(back.anchor).toBe(2);
  });

  it('selects the clicked row alone when the range crosses rows not loaded yet', () => {
    const holes = ['a', undefined, 'c', 'd'];
    const out = nextSelection(new Set(['a']), holes, 3, 0, 'range');
    expect([...out.selected]).toEqual(['d']);
    expect(out.anchor).toBe(3);
    expect([...nextSelection(new Set(), holes, 3, 2, 'range').selected]).toEqual(['c', 'd']);
  });

  it('toggles when a range has no anchor yet', () => {
    expect([...nextSelection(new Set(), ids, 2, null, 'range').selected]).toEqual(['c']);
  });
});

describe('selectModeOf', () => {
  it('reads the modifier keys', () => {
    expect(selectModeOf({ shiftKey: true })).toBe('range');
    expect(selectModeOf({ nativeEvent: { metaKey: true } })).toBe('toggle');
    expect(selectModeOf({ ctrlKey: true })).toBe('toggle');
    expect(selectModeOf({})).toBeNull();
    expect(selectModeOf(undefined)).toBeNull();
  });
});
