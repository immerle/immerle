import { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { PlayableKind, usePlayFrom } from '../query/playback';
import { HAS_MOUSE } from '../utils/pointer';
import { useT } from '../i18n/store';
import { LinkPressable } from './LinkPressable';
import { PlayButton } from './PlayButton';

const BUTTON = 40;
const MARGIN = 8;

/**
 * An album or a playlist in a grid or a carousel: its cover, a title and a
 * line below. With a mouse, hovering it offers to play it right away.
 */
export function MediaTile({
  kind,
  id,
  cover,
  title,
  subtitle,
  size,
  className = '',
}: {
  kind: PlayableKind;
  id: string;
  cover: ReactNode;
  title: string;
  subtitle?: string;
  size: number;
  className?: string;
}) {
  return (
    // The button is beside the link, not in it: a link cannot hold a control.
    // Named group: a tile sits in a carousel that reacts to hovering too.
    <View className={`group/tile ${className}`} style={{ width: size }}>
      <LinkPressable href={`/${kind}/${id}`} className="active:opacity-70">
        {/* The frame stays still while the cover grows inside it. */}
        <View className="overflow-hidden rounded-xl">
          <View className={HAS_MOUSE ? 'transition-transform duration-300 ease-out group-hover/tile:scale-105' : ''}>{cover}</View>
        </View>
        <Text numberOfLines={1} className="mt-2 text-sm font-semibold text-foreground">
          {title}
        </Text>
        <Text numberOfLines={1} className="text-xs text-muted">
          {subtitle}
        </Text>
      </LinkPressable>
      {HAS_MOUSE ? <TilePlayButton kind={kind} id={id} title={title} offset={size - BUTTON - MARGIN} /> : null}
    </View>
  );
}

function TilePlayButton({ kind, id, title, offset }: { kind: PlayableKind; id: string; title: string; offset: number }) {
  const t = useT();
  const { active, playing, toggle } = usePlayFrom(kind, id);
  return (
    <View
      className={`absolute transition-all duration-150 ${active ? '' : 'translate-y-1 opacity-0 group-hover/tile:translate-y-0 group-hover/tile:opacity-100'}`}
      style={{ left: offset, top: offset }}
    >
      {/* Out of the tab order: it would double every stop, and Play is on the page itself. */}
      <PlayButton
        playing={playing}
        onPress={() => void toggle()}
        size={BUTTON}
        tabIndex={-1}
        accessibilityLabel={playing ? t('components.player.pause') : t('components.player.playNamed', { name: title })}
      />
    </View>
  );
}
