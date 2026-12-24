import { sliderValueForKey } from './sliderKeys';
import { shortcutFor } from '../audio/shortcuts';

jest.mock('../audio/store', () => ({}));

test('slider keys stay within bounds and leave other keys alone', () => {
  expect(sliderValueForKey('ArrowRight', 98, 100, 5)).toBe(100);
  expect(sliderValueForKey('ArrowDown', 3, 100, 5)).toBe(0);
  expect(sliderValueForKey('End', 3, 100, 5)).toBe(100);
  expect(sliderValueForKey('Tab', 3, 100, 5)).toBeNull();
});

test('player shortcuts never take browser combinations', () => {
  const key = (k: string, mods = {}) => shortcutFor({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  expect(key(' ')).toBe('toggle');
  expect(key('ArrowRight')).toBe('forward');
  expect(key('ArrowRight', { shiftKey: true })).toBe('next');
  expect(key('ArrowLeft', { altKey: true })).toBeNull(); // browser back
  expect(key('m', { metaKey: true })).toBeNull(); // minimize window
});
