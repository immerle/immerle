import { initialsOf, letterAt, letterIndex, letterOf, OTHER } from './letterIndex';

const rowOf = (index: ReturnType<typeof letterIndex>, letter: string) => index.rows[index.letters.indexOf(letter)];

describe('letterOf', () => {
  it('folds accents and case onto the base letter', () => {
    expect(['É', 'é', 'Å', 'ç', 'Ø', 'ø', 'Æ', 'Œ', 'Ł', 'ß', 'b'].map(letterOf)).toEqual(['E', 'E', 'A', 'C', 'O', 'O', 'A', 'O', 'L', 'S', 'B']);
  });

  it('puts digits and symbols under #, other scripts under …', () => {
    expect(['2', '(', '!', '', '🎵'].map(letterOf)).toEqual(['#', '#', '#', '#', '#']);
    expect(['Б', 'Ω', '日'].map(letterOf)).toEqual([OTHER, OTHER, OTHER]);
  });
});

describe('letterIndex', () => {
  const names = ['2Pac', 'ABBA', 'Air', 'björk', 'Blur', 'Émilie Simon', 'Eels', 'Queen', 'The Beatles', 'Zaz'];

  it('leads each letter to its first row, a missing one to the next letter', () => {
    const index = letterIndex(initialsOf(names), false);
    expect(index.letters.join('')).toBe('#ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    expect(rowOf(index, '#')).toBe(0);
    expect(rowOf(index, 'A')).toBe(1);
    expect(rowOf(index, 'B')).toBe(3);
    expect(rowOf(index, 'C')).toBe(5); // no C or D: E
    expect(rowOf(index, 'E')).toBe(5);
    expect(rowOf(index, 'Q')).toBe(7);
    expect(rowOf(index, 'T')).toBe(8); // "The Beatles" stays under T
    expect(rowOf(index, 'Z')).toBe(9);
  });

  it('reverses the strip for a descending sort', () => {
    const index = letterIndex(initialsOf([...names].reverse()), true);
    expect(index.letters.join('')).toBe('ZYXWVUTSRQPONMLKJIHGFEDCBA#');
    expect(rowOf(index, 'Z')).toBe(0);
    expect(rowOf(index, 'Y')).toBe(1); // no Y…U: T
    expect(rowOf(index, 'E')).toBe(3);
    expect(rowOf(index, 'D')).toBe(5); // no D or C: B
    expect(rowOf(index, '#')).toBe(9);
  });

  it('adds … when names are in other scripts, and sends the end of the strip to the last letter', () => {
    const index = letterIndex(initialsOf(['Abba', 'Kino', 'Кино']), false);
    expect(index.letters.at(-1)).toBe(OTHER);
    expect(rowOf(index, OTHER)).toBe(2);
    expect(rowOf(index, 'Z')).toBe(2);
    expect(letterIndex(initialsOf(['Abba', 'Kino']), false).rows.at(-1)).toBe(1);
  });

  it('skips a start that sits apart, as when the server sorts accents after Z', () => {
    const asc = [{ initial: 'a', offset: 0 }, { initial: 'e', offset: 3 }, { initial: 'z', offset: 7 }, { initial: 'é', offset: 9 }];
    expect(rowOf(letterIndex(asc, false), 'E')).toBe(3);
    const desc = [{ initial: 'é', offset: 0 }, { initial: 'z', offset: 2 }, { initial: 'e', offset: 6 }, { initial: 'a', offset: 9 }];
    expect(rowOf(letterIndex(desc, true), 'E')).toBe(6);
  });
});

describe('letterAt', () => {
  it('maps a position along the strip to a letter, clamped to its ends', () => {
    expect(letterAt(0, 270, 27)).toBe(0);
    expect(letterAt(175, 270, 27)).toBe(17);
    expect(letterAt(-20, 270, 27)).toBe(0);
    expect(letterAt(400, 270, 27)).toBe(26);
  });
});
