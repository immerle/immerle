// Package scanner walks library folders, extracts audio metadata and populates
// the catalog idempotently. It supports full scans, incremental file events and
// periodic rescans.
package scanner

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

// Scanner indexes audio files into the catalog.
type Scanner struct {
	catalog   *persistence.CatalogRepo
	genres    *persistence.GenreRepo
	extractor *Extractor
	coversDir string
	logger    *slog.Logger

	mu       sync.Mutex
	scanning bool

	// indexMu serializes the catalog writes of indexFile: artist/album rows are
	// find-then-insert under unique indexes, so parallel ingests (bulk uploads)
	// of one new album would otherwise collide, or miss that they form a
	// various-artists album.
	indexMu sync.Mutex

	// onComplete, if set, runs after every full scan (initial, periodic or
	// manual). Used to refresh derived caches (library stats) and wake the artist
	// image enricher.
	onComplete func(context.Context, Result)

	// workers, if set, returns how many files a scan reads at once.
	workers func() int
}

// SetWorkers sets how many files a scan reads at once, re-read on each scan.
func (s *Scanner) SetWorkers(fn func() int) { s.workers = fn }

func (s *Scanner) workerCount() int {
	if s.workers == nil {
		return 1
	}
	return max(1, s.workers())
}

// Scanning reports whether a full scan is currently in progress.
func (s *Scanner) Scanning() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.scanning
}

// SetOnComplete registers a callback invoked after each full scan completes.
func (s *Scanner) SetOnComplete(fn func(context.Context, Result)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.onComplete = fn
}

// Result summarizes a scan.
type Result struct {
	Scanned int
	// Unchanged counts the files skipped because nothing changed since they
	// were last read.
	Unchanged int
	Added     int
	Updated   int
	Removed   int
	Errors    int
	Elapsed   time.Duration
}

// New builds a Scanner. coversDir receives extracted embedded cover art.
func New(catalog *persistence.CatalogRepo, genres *persistence.GenreRepo, extractor *Extractor, coversDir string, logger *slog.Logger) *Scanner {
	return &Scanner{
		catalog:   catalog,
		genres:    genres,
		extractor: extractor,
		coversDir: coversDir,
		logger:    logger,
	}
}

// ScanOptions tunes a scan.
type ScanOptions struct {
	// Full reads every file again, even the unchanged ones.
	Full bool
}

// ScanPaths scans the given roots: it reads the new and changed files, and
// prunes tracks whose files have disappeared. It is safe to call repeatedly;
// reruns do not create dupes.
func (s *Scanner) ScanPaths(ctx context.Context, paths []string, opts ScanOptions) (Result, error) {
	s.mu.Lock()
	if s.scanning {
		s.mu.Unlock()
		return Result{}, nil
	}
	s.scanning = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.scanning = false
		s.mu.Unlock()
	}()

	start := time.Now()
	var res Result

	if err := os.MkdirAll(s.coversDir, 0o755); err != nil {
		return res, err
	}

	// Track existing local files to detect removals.
	existing, err := s.catalog.AllTrackPaths(ctx)
	if err != nil {
		return res, err
	}
	known, err := s.catalog.ScannedFiles(ctx)
	if err != nil {
		return res, err
	}
	found, err := s.walk(ctx, paths)
	if err != nil {
		return res, err
	}
	res.Scanned = len(found)

	skip := map[string]bool{}
	if !opts.Full {
		skip = unchangedFiles(found, known)
	}
	run := &scanRun{start: start, existing: existing, unchanged: make(map[string]bool, len(skip))}
	// Track the ids actually seen this run. Pruning by id (not by path) is
	// essential so that a relocated/renamed file, which keeps its track id but
	// changes path, is not mistaken for a deleted file.
	seenIDs := make(map[string]bool, len(existing))
	toRead := make([]string, 0, len(found)-len(skip))
	for path := range found {
		if skip[path] {
			id := known[path].TrackID
			run.unchanged[id] = true
			seenIDs[id] = true
			continue
		}
		toRead = append(toRead, path)
	}
	res.Unchanged = len(skip)
	slices.Sort(toRead)

	// Reading a file (ffprobe, hash) is slow, mostly on a network share: do
	// several at once. indexFile serializes the catalog writes itself.
	var (
		wg    sync.WaitGroup
		resMu sync.Mutex
		queue = make(chan string)
	)
	for range min(s.workerCount(), len(toRead)) {
		wg.Go(func() {
			for path := range queue {
				id, added, err := s.indexFile(ctx, path, run)
				resMu.Lock()
				switch {
				case err != nil:
					res.Errors++
					s.logger.Warn("index error", "path", path, "error", err)
					// A file that failed to index (e.g. a transient ffprobe/read
					// error) is still present on disk (the walk just found it), so
					// keep its existing track rather than letting the prune step
					// below delete it and its annotations.
					if prevID, ok := existing[path]; ok {
						seenIDs[prevID] = true
					}
				case added:
					res.Added++
					seenIDs[id] = true
				default:
					res.Updated++
					seenIDs[id] = true
				}
				resMu.Unlock()
			}
		})
	}
	for _, path := range toRead {
		if ctx.Err() != nil {
			break
		}
		queue <- path
	}
	close(queue)
	wg.Wait()
	// An interrupted scan has not seen every file: it must not prune.
	if err := ctx.Err(); err != nil {
		return res, err
	}

	// Prune tracks that were not re-indexed this run (their files disappeared).
	// A cascading delete, not the plain one: a vanished-from-disk track is
	// exactly as gone as an explicitly deleted one, so its annotations (e.g. a
	// starred flag) must go with it — annotations has no DB-level FK to tracks
	// (item_id is polymorphic, shared with artists/albums), so a plain delete
	// would leave a dangling starred row that later crashes
	// autoplaylists' forgotten-favorites sync with a foreign key violation when
	// it tries to add that dead track id to a playlist.
	for _, id := range existing {
		if !seenIDs[id] {
			// Local-only: a provider download evicted during this scan is now
			// remote (file gone on purpose, stats kept) and must survive.
			deleted, err := s.catalog.DeleteLocalTrackCascade(ctx, id)
			if err != nil {
				s.logger.Warn("prune error", "track", id, "error", err)
				continue
			}
			if deleted {
				res.Removed++
			}
		}
	}

	for path := range known {
		if _, ok := found[path]; !ok {
			if err := s.catalog.DeleteScannedFile(ctx, path); err != nil {
				s.logger.Warn("forget file error", "path", path, "error", err)
			}
		}
	}

	// A retag moves tracks to a new album/artist row, leaving the old ones
	// empty: prune them so browse and search don't list ghost albums.
	prunedAlbums, prunedArtists, err := s.catalog.PruneEmptyAlbums(ctx, start)
	if err != nil {
		s.logger.Warn("prune empty albums error", "error", err)
	}

	res.Elapsed = time.Since(start)
	s.logger.Info("scan complete", "scanned", res.Scanned, "unchanged", res.Unchanged, "added", res.Added,
		"updated", res.Updated, "removed", res.Removed, "errors", res.Errors,
		"prunedAlbums", prunedAlbums, "prunedArtists", prunedArtists, "elapsed", res.Elapsed)
	s.mu.Lock()
	onComplete := s.onComplete
	s.mu.Unlock()
	if onComplete != nil {
		onComplete(ctx, res)
	}
	return res, nil
}

// scanRun is what indexFile needs to know about the scan it runs in.
type scanRun struct {
	start time.Time
	// existing maps the known local paths to their track id, loaded once to
	// avoid a query per file.
	existing map[string]string
	// unchanged holds the tracks whose file was checked and skipped: their rows
	// are as current as those written since start.
	unchanged map[string]bool
}

// current reports whether t's row matches its file, as far as the scan knows.
func (r *scanRun) current(t persistence.AlbumTrackLink) bool {
	return r == nil || r.unchanged[t.ID] || !t.UpdatedAt.Before(r.start.Truncate(time.Millisecond)) // as stored
}

// readVersion is part of every signature: bump it when the scanner reads
// something new from the files, so the next scan reads them all once more.
const readVersion = 1

// signature identifies the state of an audio file and of its lyrics sidecar
// without reading them.
func signature(info os.FileInfo, lyrics time.Time) string {
	var lrc int64
	if !lyrics.IsZero() {
		lrc = lyrics.UnixNano()
	}
	return fmt.Sprintf("%d:%d:%d:%d", readVersion, info.Size(), info.ModTime().UnixNano(), lrc)
}

// walk lists the audio files under roots with their current signature.
func (s *Scanner) walk(ctx context.Context, roots []string) (map[string]string, error) {
	infos := map[string]os.FileInfo{}
	lyrics := map[string]time.Time{}
	for _, root := range roots {
		// Skip configured roots that don't exist yet (e.g. the on-demand download
		// directory before the first download) instead of logging a walk error.
		if _, err := os.Stat(root); err != nil {
			continue
		}
		err := filepath.WalkDir(root, func(path string, d os.DirEntry, walkErr error) error {
			if walkErr != nil {
				s.logger.Warn("walk error", "path", path, "error", walkErr)
				return nil
			}
			if err := ctx.Err(); err != nil || d.IsDir() {
				return err
			}
			_, audio := IsAudioFile(path)
			if !audio && filepath.Ext(path) != lyricsExt {
				return nil
			}
			// Stat follows symlinks, as reading the file does. On failure the file
			// stays listed without info: indexing it reports the error.
			info, err := os.Stat(path)
			abs, _ := filepath.Abs(path)
			if audio {
				infos[abs] = info
			} else if err == nil {
				lyrics[abs] = info.ModTime()
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	found := make(map[string]string, len(infos))
	for path, info := range infos {
		found[path] = ""
		if info != nil {
			found[path] = signature(info, lyrics[lyricsPath(path)])
		}
	}
	return found, nil
}

// unchangedFiles returns the found files a scan can skip.
func unchangedFiles(found map[string]string, known map[string]persistence.ScannedFile) map[string]bool {
	same := func(path string) bool {
		sig := found[path]
		return sig != "" && known[path].Signature == sig
	}
	// One changed or removed track can turn a compilation inferred from the
	// tracks around it back into a normal album: read the whole album again.
	changedAlbums := map[string]bool{}
	for path, f := range known {
		if f.AlbumArtist == VariousArtists && !same(path) {
			changedAlbums[f.AlbumID] = true
		}
	}
	skip := map[string]bool{}
	for path := range found {
		f := known[path]
		// Identical files share a track: once the one it points to changes or
		// goes, the others have to claim it.
		if same(path) && (f.TrackPath == path || same(f.TrackPath)) && !changedAlbums[f.AlbumID] {
			skip[path] = true
		}
	}
	return skip
}

// ScanFile indexes a single file (used by the incremental watcher).
func (s *Scanner) ScanFile(ctx context.Context, path string) error {
	if _, ok := IsAudioFile(path); !ok {
		return nil
	}
	abs, _ := filepath.Abs(path)
	_, _, err := s.indexFile(ctx, abs, nil)
	return err
}

// IngestFile indexes a single file and returns the resulting track id. Used by
// the upload endpoint, which needs the id to mark ownership.
func (s *Scanner) IngestFile(ctx context.Context, path string) (string, error) {
	if _, ok := IsAudioFile(path); !ok {
		return "", fmt.Errorf("unsupported audio file: %s", filepath.Base(path))
	}
	abs, _ := filepath.Abs(path)
	id, _, err := s.indexFile(ctx, abs, nil)
	return id, err
}

// RemoveFile deletes the track for a removed file path. A cascading delete,
// same reasoning as the prune step in Scan: a removed file is gone the same
// way an explicit delete is, so its annotations must go with it too.
func (s *Scanner) RemoveFile(ctx context.Context, path string) error {
	abs, _ := filepath.Abs(path)
	existing, err := s.catalog.AllTrackPaths(ctx)
	if err != nil {
		return err
	}
	if id, ok := existing[abs]; ok {
		_, err := s.catalog.DeleteLocalTrackCascade(ctx, id)
		return err
	}
	return nil
}

// indexFile upserts the artist/album/track for a single file. It returns the
// resulting track id and whether the track was newly added. run is the scan it
// is part of, nil when indexing a single file.
func (s *Scanner) indexFile(ctx context.Context, path string, run *scanRun) (string, bool, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", false, err
	}
	// Taken before reading: a file modified meanwhile is read again next time.
	var lyrics time.Time
	if lrc, err := os.Stat(lyricsPath(path)); err == nil {
		lyrics = lrc.ModTime()
	}
	sig := signature(info, lyrics)
	md, err := s.extractor.Extract(ctx, path)
	if err != nil {
		return "", false, err
	}
	hash, err := hashFile(path)
	if err != nil {
		return "", false, err
	}
	s.indexMu.Lock()
	defer s.indexMu.Unlock()

	now := time.Now()

	siblings, err := s.inferCompilation(ctx, path, &md, run)
	if err != nil {
		return "", false, err
	}

	trackArtistID, albumID, err := s.catalog.ResolveTrackLinks(ctx, persistence.TrackLinks{
		Artist: md.Artist, ArtistSort: md.ArtistSort,
		AlbumArtist: md.AlbumArtist, AlbumArtistSort: md.AlbumArtistSort, MBArtistID: md.MBArtistID,
		Album: md.Album, AlbumSort: md.AlbumSort, MBAlbumID: md.MBAlbumID,
		Genre: md.Genre, Year: md.Year, Compilation: md.Compilation,
	}, now)
	if err != nil {
		return "", false, err
	}

	// Persist genre and cover art.
	if md.Genre != "" {
		if _, err := s.genres.Upsert(ctx, uuid.NewString(), md.Genre); err != nil {
			s.logger.Warn("genre upsert", "error", err)
		}
	}
	coverArt := ""
	if md.HasPicture && len(md.Picture) > 0 {
		if err := s.writeCover(albumID, md.Picture); err == nil {
			coverArt = albumID
		}
	} else if existing, err := s.catalog.GetAlbum(ctx, albumID); err == nil && existing.CoverArt != "" {
		coverArt = existing.CoverArt
	}

	suffix := strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), ".")
	ct, _ := IsAudioFile(path)

	// Determine if this is an add vs update before upserting.
	_, existed, _ := s.catalog.TrackExistsByMBIDOrHash(ctx, md.MBTrackID, hash)
	if !existed {
		// Also treat an exact-path match as existing.
		var paths map[string]string
		if run != nil {
			paths = run.existing
		} else {
			paths, _ = s.catalog.AllTrackPaths(ctx)
		}
		if _, ok := paths[path]; ok {
			existed = true
		}
	}

	track := models.Track{
		ID:              uuid.NewString(),
		Title:           md.Title,
		AlbumID:         albumID,
		ArtistID:        trackArtistID,
		TrackNo:         md.TrackNo,
		DiscNo:          md.DiscNo,
		Composer:        md.Composer,
		Genre:           md.Genre,
		Year:            md.Year,
		BPM:             md.BPM,
		Duration:        md.Duration,
		BitRate:         md.BitRate,
		TitleSort:       md.TitleSort,
		Work:            md.Work,
		MovementName:    md.MovementName,
		MovementNo:      md.MovementNo,
		Lyrics:          md.Lyrics,
		Participants:    md.Participants,
		ReplayGainTrack: md.ReplayGainTrack,
		ReplayGainAlbum: md.ReplayGainAlbum,
		Path:            path,
		Suffix:          suffix,
		ContentType:     ct,
		Size:            info.Size(),
		MBID:            md.MBTrackID,
		ISRC:            md.ISRC,
		FileHash:        hash,
		CoverArt:        coverArt,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	id, err := s.catalog.UpsertTrack(ctx, track)
	if err != nil {
		return "", false, err
	}
	if err := s.joinCompilation(ctx, path, siblings, albumID); err != nil {
		return "", false, err
	}
	if err := s.catalog.SaveScannedFile(ctx, path, sig, id); err != nil {
		return "", false, err
	}
	return id, !existed, nil
}

// VariousArtists is the album artist of a compilation that has no album-artist tag.
const VariousArtists = "Various Artists"

// inferCompilation makes md a compilation by VariousArtists when it has no
// album-artist tag and either carries a compilation flag or shares its album
// name and directory with a track by another artist (what beets, Navidrome and
// iTunes do). It returns those same-directory tracks, to be moved into the
// compilation album, and path's own row as it was before this indexing; an
// explicit album-artist tag always wins. Within a scan, only tracks already
// checked by it count, so stale rows of retagged files don't.
func (s *Scanner) inferCompilation(ctx context.Context, path string, md *Metadata, run *scanRun) ([]persistence.AlbumTrackLink, error) {
	if md.AlbumArtist != "" || md.Album == unknownAlbum {
		return nil, nil
	}
	tracks, err := s.catalog.TracksByAlbumName(ctx, md.Album)
	if err != nil {
		return nil, err
	}
	dir := filepath.Dir(path)
	comp := md.Compilation
	var siblings []persistence.AlbumTrackLink
	for _, t := range tracks {
		if t.Path == path {
			siblings = append(siblings, t)
			continue
		}
		if filepath.Dir(t.Path) != dir || !run.current(t) {
			continue
		}
		// Any other album artist came from a tag: leave that track alone.
		if t.AlbumArtist != t.Artist && t.AlbumArtist != VariousArtists {
			continue
		}
		siblings = append(siblings, t)
		comp = comp || mainArtist(t.Artist) != mainArtist(md.Artist)
	}
	if !comp {
		return nil, nil
	}
	// The MusicBrainz artist id is the performer's, not the album artist's.
	md.AlbumArtist, md.AlbumArtistSort, md.MBArtistID, md.Compilation = VariousArtists, VariousArtists, "", true
	return siblings, nil
}

// joinCompilation moves siblings into the compilation album albumID, then
// merges the split albums that left empty into it. The track at path was moved
// by its own upsert.
func (s *Scanner) joinCompilation(ctx context.Context, path string, siblings []persistence.AlbumTrackLink, albumID string) error {
	left := map[string]bool{}
	for _, t := range siblings {
		if t.AlbumID == albumID {
			continue
		}
		if t.Path != path {
			if err := s.catalog.SetTrackAlbum(ctx, t.ID, albumID); err != nil {
				return err
			}
		}
		left[t.AlbumID] = true
	}
	for id := range left {
		if err := s.catalog.MergeEmptyAlbum(ctx, id, albumID); err != nil {
			return err
		}
	}
	return nil
}

// mainArtist folds case and drops a "feat." credit, so "A feat. B" on a
// single-artist album with no album-artist tag doesn't make it a compilation.
func mainArtist(name string) string {
	name = strings.ToLower(name)
	for _, sep := range []string{" feat. ", " feat ", " ft. ", " ft ", " featuring ", " (feat", " [feat"} {
		if i := strings.Index(name, sep); i > 0 {
			name = name[:i]
		}
	}
	return strings.TrimSpace(name)
}

func (s *Scanner) writeCover(albumID string, data []byte) error {
	if err := os.MkdirAll(s.coversDir, 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.coversDir, albumID), data, 0o644)
}

// hashFile computes the md5 of the file contents (used for rename detection so
// that moving/renaming a file preserves its identity and annotations).
func hashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	h := md5.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
