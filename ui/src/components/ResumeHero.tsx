import { Text, useWindowDimensions, View } from 'react-native';
import { Album } from '../api/subsonic/types';
import { useAuth } from '../auth/store';
import { useT } from '../i18n/store';
import { usePlayFrom } from '../query/playback';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { text } from '../theme/text';
import { heading } from '../utils/heading';
import { CoverArt } from './CoverArt';
import { HeroBackdrop } from './HeroBackdrop';
import { LinkPressable, TextLink } from './LinkPressable';
import { Button } from './ui';

export const resumeHeroHeight = (wide: boolean) => (wide ? 320 : 248);

/**
 * Top of Home: the last album listened to, in the color of its cover, one tap
 * away from playing. Picks up where the player stopped when it still holds
 * that album.
 */
export function ResumeHero({ album, greeting }: { album: Album; greeting: string }) {
  const t = useT();
  const client = useAuth((s) => s.client);
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const { active, playing, busy, toggle } = usePlayFrom('album', album.id);
  const cover = wide ? 176 : 116;
  return (
    <HeroBackdrop url={client?.coverArtUrl(album.coverArt, 700)} height={resumeHeroHeight(wide)}>
      <Text {...heading(1)} numberOfLines={1} className={`absolute left-4 right-4 top-4 ${text.hero}`}>
        {greeting}
      </Text>
      <View className={`flex-row items-end px-4 pb-5 ${wide ? 'gap-5' : 'gap-4'}`}>
        <LinkPressable href={`/album/${album.id}`} accessibilityLabel={album.name} className="rounded-xl shadow-2xl active:opacity-70">
          <CoverArt coverArt={album.coverArt} size={cover} rounded="rounded-xl" />
        </LinkPressable>
        <View className="min-w-0 flex-1 items-start">
          <Text {...heading(2)} numberOfLines={2} className={`font-bold tracking-tight text-white ${wide ? 'text-2xl' : 'text-lg'}`}>
            {album.name}
          </Text>
          <TextLink numberOfLines={1} className="pt-1 text-sm text-white/90" href={album.artistId ? `/artist/${album.artistId}` : undefined}>
            {album.artist}
          </TextLink>
          <View className={wide ? 'pt-4' : 'pt-3'}>
            <Button
              title={t(playing ? 'components.player.pause' : active ? 'home.home.resume' : 'home.home.listen')}
              icon={playing ? 'pause' : 'play'}
              size={wide ? 'md' : 'sm'}
              loading={busy}
              onPress={() => void toggle()}
            />
          </View>
        </View>
      </View>
    </HeroBackdrop>
  );
}
