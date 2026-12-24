/**
 * The five feathers of the bird in the logo. The interface stays neutral so
 * that covers bring the color; each area of the app then owns one feather, and
 * keeps it everywhere it shows up.
 */
export const plumage = {
  red: '#f5241f',
  yellow: '#fcac01',
  green: '#13b541',
  blue: '#0e75ee',
  pink: '#ef71b8',
} as const;

export const areaColor = {
  liked: plumage.red,
  hallOfFame: plumage.yellow,
  local: plumage.green,
  radio: plumage.blue,
  jam: plumage.pink,
} as const;

/** Drawn on top of a feather, in both themes. */
export const INK = '#15181f';
