import { Platform } from 'react-native';

/**
 * Whether a mouse can reveal controls by hovering. Never true on a phone or a
 * tablet, native or web: what only shows on hover has to stay visible there.
 */
export const HAS_MOUSE = Platform.OS === 'web' && typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover)').matches;
