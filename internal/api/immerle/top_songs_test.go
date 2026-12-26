package immerle

import (
	"net/http"
	"testing"
)

func TestArtistTopSongsRankedByPlays(t *testing.T) {
	srv, token, _ := newBrowseEnv(t)

	var byGenre songListView
	getJSON(t, srv, token, "/songs?genre=House", &byGenre)
	if len(byGenre.Songs) != 2 {
		t.Fatalf("expected 2 House songs, got %d", len(byGenre.Songs))
	}
	// Play the second track of the album, so that play count and album order disagree.
	artistID, played := byGenre.Songs[1].ArtistID, byGenre.Songs[1].ID
	if st := doStatus(t, srv, http.MethodPost, "/scrobbles", token, map[string]any{"ids": []string{played}, "submission": true}); st != http.StatusNoContent {
		t.Fatalf("scrobble: status %d", st)
	}

	var top songListView
	if st := getJSON(t, srv, token, "/artists/"+artistID+"/top-songs?count=1", &top); st != http.StatusOK {
		t.Fatalf("top songs: status %d", st)
	}
	if len(top.Songs) != 1 || top.Songs[0].ID != played || top.Songs[0].PlayCount != 1 {
		t.Fatalf("expected only the played track, with its play count, got %+v", top.Songs)
	}
}
