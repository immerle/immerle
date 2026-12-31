import { knownDuration } from './knownDuration';

test('falls back to the library duration while the stream has none', () => {
  expect(knownDuration(183.4, 183)).toBe(183.4);
  expect(knownDuration(-9223372036854776, 183)).toBe(183); // ExoPlayer's C.TIME_UNSET / 1000
  expect(knownDuration(Infinity, 183)).toBe(183);
  expect(knownDuration(NaN, 183)).toBe(183);
  expect(knownDuration(0, 183)).toBe(183);
});
