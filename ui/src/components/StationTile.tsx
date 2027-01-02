import { Pressable, Text, View } from 'react-native';
import { RadioStation } from '../api/immerle/types';
import { useAuth } from '../auth/store';
import { usePlayer } from '../audio/store';
import { useRadioLike } from '../query/radio';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { HAS_MOUSE } from '../utils/pointer';
import { genreName, stationCountry } from '../utils/radioCatalogue';
import { radioCountryName } from '../utils/radioCountry';
import { IconButton } from './ui';
import { PlayButton } from './PlayButton';
import { StationCover } from './StationCover';

const BUTTON = 40;
const MARGIN = 8;

/** A radio station: its logo plays it, its heart keeps it in "My stations". */
export function StationTile({ station, size, showCountry }: { station: RadioStation; size: number; showCountry?: boolean }) {
  const t = useT();
  const colors = useColors();
  const client = useAuth((s) => s.client);
  const like = useRadioLike();
  const current = usePlayer((s) => s.songs[s.index]?.id === station.id);
  const playing = usePlayer((s) => s.songs[s.index]?.id === station.id && s.status === 'playing');
  const press = () => {
    const { toggle, playRadio } = usePlayer.getState();
    void (current ? toggle() : playRadio(station));
  };
  const genres = station.genres.slice(0, showCountry ? 1 : 2).map(genreName);
  const country = radioCountryName(stationCountry(station));
  const label = playing ? t('components.player.pause') : t('components.player.playNamed', { name: station.name });

  return (
    <View className="group/tile" style={{ width: size }}>
      <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={label} className="active:opacity-70">
        <View className="overflow-hidden rounded-xl">
          <View className={HAS_MOUSE ? 'transition-transform duration-300 ease-out group-hover/tile:scale-105' : ''}>
            <StationCover uri={station.hasCover && client ? client.radioCoverUrl(station.id) : undefined} size={size} rounded={0} light={station.coverLight} />
          </View>
          {current ? <View pointerEvents="none" className="absolute inset-0 rounded-xl border-2 border-primary" /> : null}
        </View>
      </Pressable>
      {HAS_MOUSE || current ? (
        <View
          className={`absolute transition-all duration-150 ${current ? '' : 'translate-y-1 opacity-0 group-hover/tile:translate-y-0 group-hover/tile:opacity-100'}`}
          style={{ left: size - BUTTON - MARGIN, top: size - BUTTON - MARGIN }}
        >
          {/* Out of the tab order: the logo does the same. */}
          <PlayButton playing={playing} onPress={press} size={BUTTON} tabIndex={-1} accessibilityLabel={label} />
        </View>
      ) : null}
      <View className="flex-row items-start pt-1">
        <View className="flex-1 pt-1">
          <Text numberOfLines={1} className="text-sm font-semibold text-foreground">{station.name}</Text>
          <Text numberOfLines={1} className="text-xs text-muted">{(showCountry ? [country, ...genres] : genres.length ? genres : [country]).join(', ')}</Text>
        </View>
        <IconButton
          name={station.liked ? 'heart' : 'heart-outline'}
          color={station.liked ? colors.primary : colors.muted}
          onPress={() => like.mutate({ id: station.id, liked: !station.liked })}
          accessibilityLabel={t(station.liked ? 'radio.unlike' : 'radio.like')}
        />
      </View>
    </View>
  );
}
