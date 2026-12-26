import { useState } from 'react';
import { Image } from 'expo-image';
import { PixelRatio, Text, View } from 'react-native';
import { initials } from './Avatar';
import { Ionicon } from './Ionicon';
import { useColors } from '../theme/colors';
import { useAuth } from '../auth/store';
import { useLocale } from '../i18n/store';

interface CoverArtProps {
  /** Subsonic coverArt id. */
  coverArt?: string;
  /** Pre-built URL (overrides coverArt). */
  url?: string;
  size: number;
  /** Tailwind rounding class. */
  rounded?: string;
  /** Icon shown when there is no artwork. */
  fallbackIcon?: string;
  /** Without artwork, shows this name's initials instead of the icon. */
  fallbackName?: string;
}

/**
 * Cached cover-art image. expo-image keeps a disk + memory cache keyed by URL,
 * so re-rendering large lists doesn't refetch. Builds the authenticated URL
 * from a coverArt id via the live client when `url` isn't supplied.
 */
export function CoverArt({ coverArt, url, size, rounded = 'rounded-md', fallbackIcon = 'musical-notes', fallbackName }: CoverArtProps) {
  const colors = useColors();
  const resolved = useCoverUrl(coverArt, size);
  const source = url ?? resolved;

  // Remember which URL failed, so that a new one gets its chance.
  const [failed, setFailed] = useState<string>();

  if (!source || source === failed) {
    if (fallbackName) {
      return (
        <View aria-hidden className={`items-center justify-center bg-surface-alt ${rounded}`} style={{ width: size, height: size }}>
          <Text className="font-bold text-muted" style={{ fontSize: Math.round(size * 0.34) }}>{initials(fallbackName) || '?'}</Text>
        </View>
      );
    }
    return (
      <View
        className={`items-center justify-center bg-surface-alt ${rounded}`}
        style={{ width: size, height: size }}
      >
        <Ionicon name={fallbackIcon} size={Math.round(size * 0.4)} color={colors.muted} />
      </View>
    );
  }

  return (
    <Image
      source={{ uri: source }}
      // The tint shows until the picture is there.
      style={{ width: size, height: size, backgroundColor: colors.surfaceAlt }}
      className={rounded}
      contentFit="cover"
      // Decorative: the name is always written next to it.
      accessibilityLabel=""
      onError={() => setFailed(source)}
      transition={200}
      cachePolicy="memory-disk"
    />
  );
}

// Resolve a coverArt id to a URL using the live client.
function useCoverUrl(coverArt: string | undefined, size: number): string | undefined {
  const client = useAuth((s) => s.client);
  // Generator cover URLs embed the locale: rebuild them when the language changes.
  useLocale((s) => s.preference);
  if (!coverArt || !client) return undefined;
  // `size` is in points: a sharp screen needs more pixels than that.
  return client.coverArtUrl(coverArt, Math.ceil(size * PixelRatio.get()));
}
