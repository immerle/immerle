import { avatarColor, initials } from './Avatar';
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

describe('initials', () => {
  it('takes the first two words', () => {
    expect(initials('Daft Punk')).toBe('DP');
    expect(initials('Earth, Wind & Fire')).toBe('EW');
  });

  it('skips punctuation and copes with short names', () => {
    expect(initials('(K)now')).toBe('K');
    expect(initials('élodie')).toBe('É');
    expect(initials('!!!')).toBe('');
  });
});
