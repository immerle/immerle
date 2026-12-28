import { ScrollView } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useT } from '../i18n/store';
import { Chip } from './ui';

export const LIBRARY_SECTIONS = ['albums', 'artists', 'tracks', 'genres'] as const;
export type LibrarySection = (typeof LIBRARY_SECTIONS)[number];

/** Switches between the parts of the library: playlists, albums, artists, genres. */
export function LibraryNav({ withPlaylists = false }: { withPlaylists?: boolean }) {
  const t = useT();
  const pathname = usePathname();
  const go = (href: string) => {
    if (pathname === href) return;
    // Moving between sections must not pile up screens to go back through.
    if (pathname.startsWith('/library/') && href.startsWith('/library/')) router.replace(href as never);
    else router.navigate(href as never);
  };
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerClassName={withPlaylists ? 'gap-2 px-4 py-2' : 'gap-1.5 px-3 pb-3'}
    >
      {withPlaylists ? <Chip size="sm" label={t('home.tabs.playlists')} active={pathname === '/playlists'} onPress={() => go('/playlists')} /> : null}
      {LIBRARY_SECTIONS.map((s) => (
        <Chip key={s} size="sm" label={t(`library.${s}`)} active={pathname === `/library/${s}`} onPress={() => go(`/library/${s}`)} />
      ))}
    </ScrollView>
  );
}
