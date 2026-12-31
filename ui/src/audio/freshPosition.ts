/**
 * Whether a position reported during the grace period can only come from the
 * new track, i.e. playback cannot have gone further than the time elapsed. The
 * counter then moves from the first second, while the stray events of the
 * previous track (see suppressEngineEvents) stay ignored.
 */
export function isFreshPosition(position: number, start: number, elapsedMs: number): boolean {
  return position >= start && position <= start + elapsedMs / 1000 + 0.5;
}
