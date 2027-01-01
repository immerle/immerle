/** Where the rows starting with one character begin in a sorted list. */
export interface Initial {
  initial: string;
  offset: number;
}

/** The strip's letters, in the list's order, and the row each one leads to. */
export interface LetterIndex {
  letters: string[];
  rows: number[];
}

/** The strip's entry for names in other scripts (Cyrillic, Greek, CJK…). */
export const OTHER = '…';

const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Latin letters that do not decompose into a base letter and an accent. */
const FOLD: Record<string, string> = { Æ: 'A', Đ: 'D', Ł: 'L', Ø: 'O', Œ: 'O' };

/** The strip letter of a name's first character: É→E, Ø→O, digits and symbols→#, other scripts→…. */
export function letterOf(initial: string): string {
  const c = initial.normalize('NFKD').charAt(0).toUpperCase().charAt(0);
  const folded = FOLD[c] ?? c;
  if (folded >= 'A' && folded <= 'Z') return folded;
  return /\p{L}/u.test(c) ? OTHER : '#';
}

/** The pairs of a list sorted on screen: one wherever the first character changes. */
export function initialsOf(names: readonly string[]): Initial[] {
  const out: Initial[] = [];
  names.forEach((name, offset) => {
    const initial = name.charAt(0);
    if (offset === 0 || initial !== names[offset - 1].charAt(0)) out.push({ initial, offset });
  });
  return out;
}

/**
 * The strip for a sorted list: #, A–Z, then … when some names are in other
 * scripts, reversed for a descending sort. A letter with no row leads to the
 * next one that has some (the previous one at the end of the strip).
 */
export function letterIndex(initials: readonly Initial[], desc: boolean): LetterIndex {
  const starts = new Map<string, number[]>();
  for (const { initial, offset } of initials) {
    const letter = letterOf(initial);
    starts.set(letter, [...(starts.get(letter) ?? []), offset]);
  }
  const letters = ['#', ...AZ, ...(starts.has(OTHER) ? [OTHER] : [])];
  if (desc) letters.reverse();

  // A letter can start twice when the order on screen puts some names apart
  // (the server sorts "Élan" after Z): take its first start after the previous letter's.
  let floor = 0;
  const own = letters.map((letter) => {
    const offsets = starts.get(letter);
    if (!offsets) return undefined;
    const after = offsets.filter((o) => o >= floor);
    floor = Math.min(...(after.length ? after : offsets));
    return floor;
  });

  const last = [...own].reverse().find((o) => o !== undefined) ?? 0;
  const rows: number[] = [];
  let next = last;
  for (let i = own.length - 1; i >= 0; i--) {
    next = own[i] ?? next;
    rows[i] = next;
  }
  return { letters, rows };
}

/** The strip letter under a finger `y` pixels down a strip `height` tall. */
export function letterAt(y: number, height: number, count: number): number {
  if (height <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor((y / height) * count)));
}
