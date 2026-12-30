/**
 * The duration the engine reports, when it knows it. A stream still being
 * transcoded has no length yet: ExoPlayer then reports C.TIME_UNSET (a huge
 * negative number) and a browser Infinity, which would pin the progress bar.
 * The library's duration stands in for it.
 */
export function knownDuration(reported: number, fallback: number): number {
  return Number.isFinite(reported) && reported > 0 ? reported : fallback;
}
