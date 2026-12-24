import { placeMenu } from './menuAnchor';

const win = { width: 1200, height: 800 };
const menu = { width: 280, height: 400 };

describe('placeMenu', () => {
  it('opens at the anchor when there is room', () => {
    expect(placeMenu({ x: 100, y: 100 }, menu, win)).toEqual({ left: 100, top: 100 });
  });
  it('opens leftwards near the right edge', () => {
    expect(placeMenu({ x: 1180, y: 100 }, menu, win).left).toBe(900);
  });
  it('moves up near the bottom, and never leaves the window', () => {
    expect(placeMenu({ x: 100, y: 790 }, menu, win).top).toBe(392);
    expect(placeMenu({ x: 100, y: 790 }, { width: 280, height: 900 }, win).top).toBe(8);
  });
});
