import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import { heading } from '../src/utils/heading';
import { CoverArt } from '../src/components/CoverArt';
import { NowPlayingBackdrop } from '../src/components/NowPlayingBackdrop';
import { IconButton } from '../src/components/ui';
import { PlayButton } from '../src/components/PlayButton';
import { CastButton, usePlayingElsewhere } from '../src/components/PlayerBar';
import { Lyrics } from '../src/components/Lyrics';
import { usePlayer } from '../src/audio/store';
import { useAuth } from '../src/auth/store';
import { useLyrics } from '../src/query/lyrics';
import { formatDuration } from '../src/utils/format';
import { sliderKeyboardProps } from '../src/utils/sliderKeys';
import { useUI } from '../src/stores/ui';
import { useContentWidth } from '../src/theme/useContentWidth';
import { WIDE_BREAKPOINT } from '../src/theme/layout';
import { useColors } from '../src/theme/colors';
import { useT } from '../src/i18n/store';

/**
 * Full-screen "now playing". Presented modally. Shows large artwork, a seekable
 * progress bar, primary transport controls, and repeat mode. Track/queue state
 * comes entirely from the player store, so it mirrors whatever the OS controls
 * (lockscreen/MediaSession) do too.
 */
export default function Player() {
  const t = useT();
  const colors = useColors();
  const { width: windowWidth, height } = useWindowDimensions();
  const width = useContentWidth();
  const queueOpen = useUI((s) => s.queueOpen);
  const toggleQueue = useUI((s) => s.toggleQueue);
  // Side by side when there is room: the artwork fills the height it is given.
  const wide = windowWidth >= WIDE_BREAKPOINT && width > height;
  const song = usePlayer((s) => (s.index >= 0 ? s.songs[s.index] : undefined));
  const status = usePlayer((s) => s.status);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const repeat = usePlayer((s) => s.repeat);
  const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const seekTo = usePlayer((s) => s.seekTo);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const shuffle = usePlayer((s) => s.shuffle);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  // Another device has claimed active playback: play/pause, seek, skip,
  // shuffle and repeat all still work — the store turns them into remote
  // commands the active device picks up (see usePlayer.isSpectating).
  const myId = useAuth((s) => s.client?.getSession()?.deviceId);
  const castTargetId = usePlayer((s) => s.castTargetId);
  const remoteControlled = !!castTargetId && castTargetId !== myId;
  const playingElsewhere = usePlayingElsewhere();

  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [showLyrics, setShowLyrics] = useState(false);

  const { data: lyrics } = useLyrics(song?.id);
  const hasLyrics = !!lyrics && lyrics.lines.length > 0;
  const lyricsVisible = showLyrics && hasLyrics;
  const client = useAuth((s) => s.client);
  // Beside the lyrics on desktop, the artwork shares its column with the controls.
  const coverSize = !wide
    ? Math.min(width - 48, height - 420, 420)
    : lyricsVisible
      ? Math.max(120, Math.round(Math.min(height - 400, width * 0.32, 420)))
      : Math.round(Math.min(height - 220, width * 0.4, 560));

  if (!song) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <Text className="text-muted">{t('media.player.nothingPlaying')}</Text>
        <Pressable onPress={() => router.back()} className="mt-4">
          <Text className="text-primary">{t('media.player.close')}</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const isPlaying = status === 'playing';
  const besideLyrics = wide && lyricsVisible;
  const cover = <CoverArt coverArt={song.coverArt} url={song.coverUrl} size={coverSize} rounded="rounded-2xl" />;
  const shownPosition = scrubbing ?? position;
  const repeatIcon = repeat === 'track' ? 'repeat' : 'repeat';
  const repeatActive = repeat !== 'off';

  return (
    <SafeAreaView className="flex-1 bg-background">
      <NowPlayingBackdrop url={song.coverUrl ?? client?.coverArtUrl(song.coverArt, 700)} />
      {/* iOS presents this as a sheet with no top inset: give the header room below the sheet's edge. */}
      <View className="flex-row items-center justify-between px-6 pt-2 ios:pt-6">
        <IconButton name="chevron-down" size={28} onPress={() => router.back()} accessibilityLabel={t('media.player.close')} />
        <Text className="text-sm font-medium text-muted">{t('media.player.nowPlaying')}</Text>
        <View className="flex-row items-center gap-3">
          {hasLyrics ? (
            <IconButton
              name="mic"
              size={22}
              color={lyricsVisible ? colors.primary : colors.muted}
              onPress={() => setShowLyrics((v) => !v)}
              accessibilityLabel={t('media.player.lyrics')}
            />
          ) : null}
          <CastButton active={remoteControlled} />
          <IconButton
            name="list"
            size={24}
            color={windowWidth >= WIDE_BREAKPOINT && queueOpen ? colors.primary : undefined}
            onPress={() => (windowWidth >= WIDE_BREAKPOINT ? toggleQueue() : router.push('/queue'))}
            accessibilityLabel={t('media.player.queue')} />
        </View>
      </View>

      <View className={wide ? 'w-full max-w-6xl flex-1 flex-row-reverse items-center justify-center gap-16 self-center px-12' : 'flex-1 justify-center px-6 pb-6'}>
        {lyricsVisible && lyrics ? (
          <View className={wide ? 'min-w-0 flex-1 self-stretch' : 'flex-1'}>
            <Lyrics key={song.id} lines={lyrics.lines} synced={lyrics.synced} positionMs={shownPosition * 1000} large={wide} />
          </View>
        ) : wide ? null : (
          <View className="items-center">{cover}</View>
        )}

        <View className={wide && !besideLyrics ? 'min-w-0 flex-1' : ''} style={besideLyrics ? { width: Math.max(coverSize, 340) } : undefined}>
          {besideLyrics ? <View className="pb-6">{cover}</View> : null}
          <View className={wide ? '' : lyricsVisible ? 'flex-row items-center gap-3 pt-5' : 'pt-8'}>
            {lyricsVisible && !wide ? <CoverArt coverArt={song.coverArt} url={song.coverUrl} size={52} rounded="rounded-md" /> : null}
            <View className={wide ? '' : 'min-w-0 flex-shrink'}>
              <Text {...heading(1)} numberOfLines={wide ? 3 : 1} className={`font-bold text-foreground tracking-tight ${besideLyrics ? 'text-2xl' : wide ? 'text-4xl' : lyricsVisible ? 'text-lg' : 'text-2xl'}`}>
                {song.title}
              </Text>
              <Text numberOfLines={1} className={lyricsVisible && !wide ? 'text-sm text-muted' : 'pt-1 text-lg text-muted'}>
                {playingElsewhere.elsewhere
                  ? playingElsewhere.name
                    ? t('media.player.castPlayingOnDevice', { name: playingElsewhere.name })
                    : t('media.player.castPlayingElsewhere')
                  : song.artist}
              </Text>
            </View>
          </View>

          <View className={lyricsVisible && !wide ? 'pt-3' : 'pt-6'}>
            <Slider
              style={{ opacity: song.remote ? 0.7 : 1 }}
              {...sliderKeyboardProps({
                label: t('components.player.seek'),
                value: shownPosition,
                max: duration > 0 ? duration : 1,
                step: 5,
                valueText: t('components.player.seekValue', { position: formatDuration(shownPosition), duration: formatDuration(duration) }),
                onChange: (v) => void seekTo(v),
              })}
              minimumValue={0}
              maximumValue={duration > 0 ? duration : 1}
              value={shownPosition}
              minimumTrackTintColor={colors.primary}
              maximumTrackTintColor={colors.foreground + '33'}
              thumbTintColor={colors.primary}
              onValueChange={(v) => setScrubbing(v)}
              onSlidingComplete={(v) => {
                setScrubbing(null);
                void seekTo(v);
              }}
            />
            <View className="flex-row justify-between">
              <Text className="text-xs text-muted" style={{ fontVariant: ['tabular-nums'] }}>{formatDuration(shownPosition)}</Text>
              <Text className="text-xs text-muted" style={{ fontVariant: ['tabular-nums'] }}>{formatDuration(duration)}</Text>
            </View>
            {song.remote ? (
              <Text className="pt-1 text-center text-xs text-muted">{t('media.player.seekUnavailableRemote')}</Text>
            ) : null}
          </View>

          <View className={`flex-row items-center justify-between px-2 ${lyricsVisible && !wide ? 'pt-2' : 'pt-6'}`}>
            <IconButton
              name={repeatIcon}
              size={24}
              color={repeatActive ? colors.primary : colors.muted}
              onPress={cycleRepeat}
              accessibilityLabel={t('media.player.repeat')}
            />
            <IconButton name="play-skip-back" size={34} onPress={previous} accessibilityLabel={t('media.player.previous')} />
            <PlayButton playing={isPlaying} onPress={toggle} size={lyricsVisible && !wide ? 60 : 72} />
            <IconButton name="play-skip-forward" size={34} onPress={next} accessibilityLabel={t('media.player.next')} />
            <IconButton
              name="shuffle"
              size={24}
              color={shuffle ? colors.primary : colors.muted}
              onPress={toggleShuffle}
              accessibilityLabel={t('media.player.shuffle')}
            />
          </View>
        </View>

        {/* Last in the reversed desktop row, so on the left. */}
        {wide && !lyricsVisible ? cover : null}
      </View>
    </SafeAreaView>
  );
}
