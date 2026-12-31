import { memo } from 'react';
import { Album } from '../api/subsonic/types';
import { CoverArt } from './CoverArt';
import { MediaTile } from './MediaTile';

/** Grid card for an album. Width is set by the parent grid column. */
export const AlbumCard = memo(function AlbumCard({ album, width }: { album: Album; width: number }) {
  return (
    <MediaTile
      kind="album"
      id={album.id}
      size={width}
      className="mb-4"
      cover={<CoverArt coverArt={album.coverArt} size={width} rounded="rounded-xl" />}
      title={album.name}
      subtitle={[album.artist, album.year].filter(Boolean).join(' · ')}
    />
  );
});

/** Horizontal list tile used in carousels on the Home screen. */
export const AlbumTile = memo(function AlbumTile({ album, size = 140 }: { album: Album; size?: number }) {
  return (
    <MediaTile
      kind="album"
      id={album.id}
      size={size}
      className="mr-3"
      cover={<CoverArt coverArt={album.coverArt} size={size} rounded="rounded-xl" />}
      title={album.name}
      subtitle={album.artist}
    />
  );
});
