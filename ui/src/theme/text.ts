/**
 * Named text styles for titles, so that the same kind of title looks the same on
 * every screen. Running text keeps to `text-base` (items), `text-sm text-muted`
 * (secondary) and `text-xs text-muted` (captions).
 */
export const text = {
  /** Name of an album, artist or playlist over its artwork. */
  heroWide: 'text-5xl font-extrabold tracking-tight text-white',
  hero: 'text-3xl font-extrabold tracking-tight text-white',
  /** Title of a page without artwork. */
  page: 'text-3xl font-bold tracking-tight text-foreground',
  /** Title of a section within a page. */
  section: 'text-xl font-bold tracking-tight text-foreground',
  /** Title of a dialog or a sheet. */
  dialog: 'text-lg font-bold tracking-tight text-foreground',
  /** Title of a card or a settings group. */
  card: 'text-base font-semibold text-foreground',
};
