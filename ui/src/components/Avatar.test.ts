import { avatarColor } from './Avatar';
import { plumage } from '../theme/plumage';

describe('avatarColor', () => {
  it('keeps the same feather for a username', () => {
    expect(avatarColor('alex')).toBe(avatarColor('alex'));
    expect(Object.values(plumage)).toContain(avatarColor('alex'));
  });

  it('has a color for an empty username', () => {
    expect(Object.values(plumage)).toContain(avatarColor(''));
  });
});
