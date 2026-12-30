import { Song } from '../api/subsonic/types';
import { usePlayer } from '../audio/store';
import { useT } from '../i18n/store';
import { PlayButton } from './PlayButton';

/** Whether the queue was started from this list: it holds all of it, and is on one of its tracks. */
export function isPlayingFrom(list: Song[], queue: Song[], index: number): boolean {
  const current = queue[index]?.id;
  if (!current || !list.some((s) => s.id === current)) return false;
  const queued = new Set(queue.map((s) => s.id));
  return list.every((s) => queued.has(s.id));
}

/**
 * Play button of an album or playlist page. Once its music is in the player it
 * pauses and resumes it, instead of starting over.
 */
export function ContextPlayButton({ songs, onStart, accessibilityLabel }: {
  songs: Song[];
  onStart: () => void;
  accessibilityLabel: string;
}) {
  const t = useT();
  const active = usePlayer((s) => isPlayingFrom(songs, s.songs, s.index));
  const playing = usePlayer((s) => s.status === 'playing') && active;
  const toggle = usePlayer((s) => s.toggle);
  return (
    <PlayButton
      playing={playing}
      onPress={active ? () => void toggle() : onStart}
      size={56}
      disabled={songs.length === 0}
      accessibilityLabel={playing ? t('components.player.pause') : accessibilityLabel}
    />
  );
}
