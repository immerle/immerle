import { isFreshPosition } from './freshPosition';

test('tells the new track from late events of the previous one', () => {
  // One second after starting a track from the beginning.
  expect(isFreshPosition(0.9, 0, 1000)).toBe(true);
  expect(isFreshPosition(95, 0, 1000)).toBe(false); // previous track, 1:35 in
  // Resumed at 1:00 by another device: neither before nor far beyond.
  expect(isFreshPosition(60.5, 60, 1000)).toBe(true);
  expect(isFreshPosition(12, 60, 1000)).toBe(false);
});
