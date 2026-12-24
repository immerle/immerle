import { useEffect } from 'react';
import { Platform } from 'react-native';
import { usePlayer } from './store';

const SEEK_SECONDS = 5;

export type PlayerShortcut = 'toggle' | 'back' | 'forward' | 'previous' | 'next' | 'mute';

/** The player action bound to a key press, if any. */
export function shortcutFor(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>): PlayerShortcut | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === ' ') return 'toggle';
  if (e.key === 'ArrowLeft') return e.shiftKey ? 'previous' : 'back';
  if (e.key === 'ArrowRight') return e.shiftKey ? 'next' : 'forward';
  if (e.key.toLowerCase() === 'm') return 'mute';
  return null;
}

/** Whether the focused element needs this key for itself. */
function ownsKey(el: Element | null, action: PlayerShortcut, tabbing: boolean): boolean {
  if (!el || el === document.body) return false;
  if (el.closest('input, textarea, select, [contenteditable="true"]')) return true;
  if (el.closest('[role="slider"]')) return action === 'back' || action === 'forward';
  // A button reached with Tab reacts to Space. One that was merely clicked
  // keeps the focus too, but there Space is expected to pause the music.
  return action === 'toggle' && tabbing;
}

/** Web keyboard shortcuts: Space, arrows to seek, Shift+arrows to skip, M to mute. */
export function usePlayerShortcuts() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let volumeBeforeMute = 1;
    // Not :focus-visible, which any key press turns on for a clicked button.
    let tabbing = false;
    const onPointer = () => {
      tabbing = false;
    };
    const run = (action: PlayerShortcut) => {
      const p = usePlayer.getState();
      const seek = (to: number) => void p.seekTo(Math.max(0, p.duration > 0 ? Math.min(to, p.duration) : to));
      switch (action) {
        case 'toggle':
          return void p.toggle();
        case 'back':
          return seek(p.position - SEEK_SECONDS);
        case 'forward':
          return seek(p.position + SEEK_SECONDS);
        case 'previous':
          return void p.previous();
        case 'next':
          return void p.next();
        case 'mute':
          if (p.volume > 0) volumeBeforeMute = p.volume;
          return p.setVolume(p.volume > 0 ? 0 : volumeBeforeMute);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbing = true;
      const action = shortcutFor(e);
      if (!action || usePlayer.getState().index < 0) return;
      if (ownsKey(document.activeElement, action, tabbing) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      e.stopPropagation(); // the clicked button that still has the focus must not fire again
      if (!e.repeat || action === 'back' || action === 'forward') run(action);
    };
    // Capture phase, like SearchOverlay: React Native Web swallows keydown.
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);
}
