import { Text, View } from 'react-native';
import { INK, plumage } from '../theme/plumage';

const FEATHERS = Object.values(plumage);

/** A member's color: always the same one, picked from their username. */
export function avatarColor(username: string): string {
  let h = 0;
  for (let i = 0; i < username.length; i++) h = (h * 31 + username.charCodeAt(i)) >>> 0;
  return FEATHERS[h % FEATHERS.length];
}

/** The first letters of a name's first two words. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => [...word].find((c) => /[\p{L}\p{N}]/u.test(c)))
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/**
 * A member's initial on their color. `username` picks the color, so that it
 * survives a change of display name.
 */
export function Avatar({ name, username, size }: { name: string; username?: string; size: number }) {
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{ width: size, height: size, backgroundColor: avatarColor(username || name) }}
    >
      <Text className="font-bold" style={{ color: INK, fontSize: Math.round(size * 0.4) }}>{name.charAt(0).toUpperCase()}</Text>
    </View>
  );
}
