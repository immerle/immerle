// Command iml is a minimal, UI-less terminal client for an immerle
// server: search songs/albums/artists/playlists over the native API and play
// them.
// No queue editing, no casting -- search, pick, play, next.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"time"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
	"golang.org/x/term"
)

type scope int

const (
	scopeSong scope = iota
	scopeAlbum
	scopeArtist
	scopePlaylist
	scopeCount // number of scopes, for tab cycling
)

func (s scope) String() string {
	return [...]string{"song", "album", "artist", "playlist"}[s]
}

var scopePrefixes = map[string]scope{"song": scopeSong, "album": scopeAlbum, "artist": scopeArtist, "playlist": scopePlaylist}

var (
	headerStyle   = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FAFAFA")).Background(lipgloss.Color("#7D56F4")).Padding(0, 1)
	selectedStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FAFAFA")).Background(lipgloss.Color("#3A3A3A"))
	dimStyle      = lipgloss.NewStyle().Foreground(lipgloss.Color("#626262"))
	statusStyle   = lipgloss.NewStyle().Foreground(lipgloss.Color("#FAFAFA")).Background(lipgloss.Color("#333333")).Padding(0, 1)
)

// defaultWidth/defaultHeight are used for the first frame or two, before
// bubbletea's initial tea.WindowSizeMsg arrives.
const defaultWidth, defaultHeight = 80, 24

// truncate cuts s to at most max runes, replacing the last one with an
// ellipsis when it had to cut -- keeps result rows from wrapping past the
// terminal width.
func truncate(s string, max int) string {
	r := []rune(s)
	if max <= 0 || len(r) <= max {
		return s
	}
	if max == 1 {
		return string(r[:1])
	}
	return string(r[:max-1]) + "…"
}

// parseQueryPrefix splits a leading "/song", "/album", "/artist" or "/playlist" off the
// query text and returns the scope it selects. Typing "/playlist" switches
// scope immediately (term is whatever follows, often still empty).
func parseQueryPrefix(raw string) (sc scope, term string, ok bool) {
	rest, found := strings.CutPrefix(raw, "/")
	if !found {
		return 0, raw, false
	}
	word, remainder, _ := strings.Cut(rest, " ")
	sc, ok = scopePrefixes[word]
	if !ok {
		return 0, raw, false
	}
	return sc, remainder, true
}

type repeatMode int

const (
	repeatOff repeatMode = iota
	repeatAll
	repeatOne
)

func (r repeatMode) String() string {
	return [...]string{"off", "all", "one"}[r]
}

// result is a unified, playable search hit: a song plays itself; an album,
// artist or playlist expands to its track list (fetched lazily on selection).
type result struct {
	kind     scope
	id       string
	title    string
	subtitle string
	tracks   []Song // pre-filled only for kind == scopeSong
}

type model struct {
	client *Client
	player *Player

	query   string
	scope   scope
	results []result
	cursor  int
	status  string
	// typing routes every key to the search bar; otherwise letters are
	// playback controls. "/" focuses the search bar, esc leaves it.
	typing bool

	queue           []Song
	queuePlaylistID string // set only when queue came from a playlist -- needed to resolve unresolved (federated) entries
	queuePos        int
	playing         bool
	failures        int // consecutive tracks that failed to play, to stop once the whole queue is unplayable
	repeat          repeatMode
	shuffle         bool

	width, height int
}

func initialModel(c *Client, p *Player) model {
	return model{client: c, player: p, typing: true, status: "type to search, tab to change scope, enter to play"}
}

func (m model) Init() tea.Cmd { return nil }

type searchDoneMsg struct {
	query   string
	scope   scope
	results []result
	err     error
}

type tracksLoadedMsg struct {
	tracks     []Song
	playlistID string // set only when tracks came from a playlist
	err        error
}

func (m model) searchCmd() tea.Cmd {
	query, sc, client := m.query, m.scope, m.client
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		if sc == scopePlaylist {
			out, err := playlistResults(ctx, client, query)
			return searchDoneMsg{query: query, scope: sc, results: out, err: err}
		}
		if query == "" {
			return searchDoneMsg{query: query, scope: sc}
		}

		hits, err := client.Search(ctx, query, sc.String())
		if err != nil {
			return searchDoneMsg{query: query, scope: sc, err: err}
		}
		var out []result
		for _, h := range hits {
			switch {
			case h.Song != nil:
				out = append(out, result{kind: scopeSong, id: h.Song.ID, title: h.Song.Title, subtitle: h.Song.Artist, tracks: []Song{*h.Song}})
			case h.Album != nil:
				out = append(out, result{kind: scopeAlbum, id: h.Album.ID, title: h.Album.Name, subtitle: h.Album.Artist})
			case h.Artist != nil:
				out = append(out, result{kind: scopeArtist, id: h.Artist.ID, title: h.Artist.Name, subtitle: fmt.Sprintf("%d albums", h.Artist.AlbumCount)})
			}
		}
		return searchDoneMsg{query: query, scope: sc, results: out}
	}
}

// playlistResults merges Liked Songs, the caller's own playlists (filtered
// locally by name) and the public playlists the server search finds. An empty
// query lists Liked Songs and every playlist of the caller.
func playlistResults(ctx context.Context, client *Client, query string) ([]result, error) {
	mine, err := client.MyPlaylists(ctx)
	if err != nil {
		return nil, err
	}
	var out []result
	if matchesLiked(query) {
		out = append(out, result{kind: scopePlaylist, id: likedPlaylistID, title: "Liked Songs", subtitle: "your favorites"})
	}
	seen := map[string]bool{}
	add := func(p Playlist) {
		if !seen[p.ID] {
			seen[p.ID] = true
			out = append(out, result{kind: scopePlaylist, id: p.ID, title: p.Name, subtitle: fmt.Sprintf("%d songs", p.SongCount)})
		}
	}
	q := strings.ToLower(strings.TrimSpace(query))
	for _, p := range mine {
		if strings.Contains(strings.ToLower(p.Name), q) {
			add(p)
		}
	}
	if q == "" {
		return out, nil
	}
	hits, err := client.Search(ctx, query, scopePlaylist.String())
	if err != nil {
		return nil, err
	}
	for _, h := range hits {
		if h.Playlist != nil {
			add(*h.Playlist)
		}
	}
	return out, nil
}

func (m model) loadTracksCmd(r result) tea.Cmd {
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		if len(r.tracks) > 0 {
			return tracksLoadedMsg{tracks: r.tracks}
		}
		var tracks []Song
		var err error
		var playlistID string
		switch r.kind {
		case scopeAlbum:
			tracks, err = m.client.AlbumTracks(ctx, r.id)
		case scopeArtist:
			tracks, err = m.client.ArtistTracks(ctx, r.id)
		case scopePlaylist:
			if r.id == likedPlaylistID {
				tracks, err = m.client.LikedSongs(ctx)
				break
			}
			tracks, err = m.client.PlaylistTracks(ctx, r.id)
			playlistID = r.id
		}
		return tracksLoadedMsg{tracks: tracks, playlistID: playlistID, err: err}
	}
}

// likedPlaylistID marks the virtual "Liked Songs" playlist: it isn't a real
// playlist, so the server search never returns it.
const likedPlaylistID = "liked"

// matchesLiked reports whether a playlist query names the liked songs, in
// English or French ("liked", "j'aime", "favoris"...). An empty query matches.
func matchesLiked(query string) bool {
	q := strings.ToLower(strings.TrimSpace(query))
	for _, name := range []string{"liked songs", "j'aime", "favorites", "favoris", "titres likés"} {
		if strings.HasPrefix(name, q) || strings.Contains(q, name) {
			return true
		}
	}
	return false
}

// streamReadyMsg carries the signed stream URL resolved for the track at
// queuePos when it was requested (see playCurrentCmd) -- fetching it is a
// network call, so it can't happen synchronously inside Update.
type streamReadyMsg struct {
	pos   int // queuePos it was requested for: a later skip makes it stale
	track Song
	url   string
	err   error
}

// playCurrentCmd resolves the stream URL for the track at queuePos, or nil
// (nothing to play) once the queue is exhausted -- the caller sets the
// "queue finished" status in that case. A federated-playlist entry that
// hasn't been matched to a real track yet (Unresolved, empty id) is resolved
// first -- the server checks the local catalog, then on-demand providers.
func (m model) playCurrentCmd() tea.Cmd {
	if m.queuePos >= len(m.queue) {
		return nil
	}
	pos, t := m.queuePos, m.queue[m.queuePos]
	client := m.client
	playlistID := m.queuePlaylistID
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if t.Unresolved {
			resolved, err := client.ResolvePlaylistTrack(ctx, playlistID, t.Position)
			if err != nil {
				return streamReadyMsg{pos: pos, track: t, err: fmt.Errorf("resolve: %w", err)}
			}
			t = resolved
		}
		url, err := client.StreamURL(ctx, t.ID)
		return streamReadyMsg{pos: pos, track: t, url: url, err: err}
	}
}

// typeText appends typed text to the search query.
func (m model) typeText(text string) (tea.Model, tea.Cmd) {
	m.query += text
	m.applyPrefix()
	return m, m.searchCmd()
}

// applyPrefix switches scope and consumes the "/type" prefix from the query
// once it's recognized, so the search itself only sees the actual term.
func (m *model) applyPrefix() {
	if sc, term, ok := parseQueryPrefix(m.query); ok {
		m.scope = sc
		m.query = term
		m.cursor = 0
	}
}

// advance moves to the next queue slot after the caller has already
// incremented queuePos (a manual skip, or trackFinished below): with
// repeat-all it wraps back to the start instead of stopping. A manual skip
// always moves forward regardless of repeat-one -- only a track finishing on
// its own (trackFinished) replays it.
func (m *model) advance() tea.Cmd {
	if m.queuePos >= len(m.queue) {
		if m.repeat == repeatAll && len(m.queue) > 0 {
			m.queuePos = 0
		} else {
			m.playing = false
			m.status = "queue finished"
			return nil
		}
	}
	return m.playCurrentCmd()
}

// trackFinished handles the queue advancing after a track completes on its
// own: repeat-one replays the same slot, everything else defers to advance.
func (m *model) trackFinished() tea.Cmd {
	if m.repeat == repeatOne {
		return m.playCurrentCmd()
	}
	m.queuePos++
	return m.advance()
}

// skipFailed moves past a track that couldn't be resolved, streamed or
// decoded instead of stopping the whole queue -- unless every track in a row
// has failed, so an unplayable queue doesn't loop forever under repeat-all.
func (m *model) skipFailed(err error) tea.Cmd {
	t := m.queue[m.queuePos]
	m.failures++
	if m.failures >= len(m.queue) {
		m.playing = false
		m.status = "nothing playable in this queue: " + err.Error()
		return nil
	}
	m.status = fmt.Sprintf("skipped %s - %s: %v", t.Artist, t.Title, err)
	m.queuePos++
	return m.advance()
}

type likeDoneMsg struct{ err error }

// toggleLike stars or unstars the current track, updating it optimistically.
func (m *model) toggleLike() tea.Cmd {
	if !m.playing || m.queuePos >= len(m.queue) || m.queue[m.queuePos].ID == "" {
		return nil
	}
	t := &m.queue[m.queuePos]
	liked := t.Starred == nil
	if liked {
		now := time.Now().Format(time.RFC3339)
		t.Starred = &now
		m.status = "liked " + t.Title
	} else {
		t.Starred = nil
		m.status = "unliked " + t.Title
	}
	client, id := m.client, t.ID
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return likeDoneMsg{err: client.SetLiked(ctx, id, liked)}
	}
}

// shuffleFrom shuffles m.queue[from:] in place.
func shuffleFrom(queue []Song, from int) {
	rest := queue[from:]
	rand.Shuffle(len(rest), func(i, j int) { rest[i], rest[j] = rest[j], rest[i] })
}

func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
		return m, nil

	case tea.PasteMsg:
		if m.typing {
			return m.typeText(strings.Join(strings.Fields(msg.Content), " "))
		}

	case tea.KeyPressMsg:
		switch msg.String() {
		case "ctrl+c":
			return m, tea.Quit
		case "tab":
			m.scope = (m.scope + 1) % scopeCount
			m.cursor = 0
			return m, m.searchCmd()
		case "enter":
			if m.cursor < len(m.results) {
				r := m.results[m.cursor]
				return m, m.loadTracksCmd(r)
			}
		case "up":
			if m.cursor > 0 {
				m.cursor--
			}
		case "down":
			if m.cursor < len(m.results)-1 {
				m.cursor++
			}
		case "esc":
			m.typing = false
			m.status = "controls: / to search"
		case "backspace":
			if m.typing && len(m.query) > 0 {
				r := []rune(m.query)
				m.query = string(r[:len(r)-1])
				return m, m.searchCmd()
			}
		case "space":
			if m.typing {
				return m.typeText(" ")
			}
			m.player.TogglePause()
		default:
			if msg.Text == "" {
				return m, nil
			}
			if m.typing {
				return m.typeText(msg.Text)
			}
			switch msg.Text {
			case "/":
				m.typing = true
				m.status = "searching: esc for controls"
			case "q":
				return m, tea.Quit
			case "n":
				if len(m.queue) > 0 {
					m.player.Stop()
					m.failures = 0
					m.queuePos++
					return m, m.advance()
				}
			case "+", "=":
				vol := m.player.AdjustVolume(volumeStep)
				m.status = fmt.Sprintf("volume %d%%", int(vol*100+0.5))
			case "-":
				vol := m.player.AdjustVolume(-volumeStep)
				m.status = fmt.Sprintf("volume %d%%", int(vol*100+0.5))
			case "l":
				return m, m.toggleLike()
			case "r":
				m.repeat = (m.repeat + 1) % 3
				m.status = "repeat: " + m.repeat.String()
			case "s":
				m.shuffle = !m.shuffle
				if m.shuffle && m.queuePos+1 < len(m.queue) {
					shuffleFrom(m.queue, m.queuePos+1)
				}
				m.status = fmt.Sprintf("shuffle: %v", m.shuffle)
			}
		}

	case searchDoneMsg:
		if msg.query != m.query || msg.scope != m.scope {
			return m, nil // an older keystroke's search answering late
		}
		if msg.err != nil {
			m.status = "search error: " + msg.err.Error()
			return m, nil
		}
		m.results = msg.results
		m.cursor = 0

	case tracksLoadedMsg:
		if msg.err != nil {
			m.status = "error: " + msg.err.Error()
			return m, nil
		}
		m.queue = msg.tracks
		m.queuePlaylistID = msg.playlistID
		if m.shuffle {
			shuffleFrom(m.queue, 0)
		}
		m.queuePos = 0
		m.failures = 0
		m.typing = false // letters are playback controls again once something plays
		return m, m.advance()

	case streamReadyMsg:
		if msg.pos != m.queuePos || m.queuePos >= len(m.queue) {
			return m, nil // skipped past while it was resolving
		}
		if msg.err != nil {
			return m, m.skipFailed(msg.err)
		}
		m.queue[m.queuePos] = msg.track // cache the resolved track so repeat/replay skips re-resolving
		m.player.Play(msg.url)
		m.playing = true
		heart := ""
		if msg.track.Starred != nil {
			heart = " ♥"
		}
		m.status = fmt.Sprintf("playing %s - %s%s (%d/%d)", msg.track.Artist, msg.track.Title, heart, m.queuePos+1, len(m.queue))

	case likeDoneMsg:
		if msg.err != nil {
			m.status = "like failed: " + msg.err.Error()
		}

	case playerMsg:
		if msg.err != nil && m.queuePos < len(m.queue) {
			return m, m.skipFailed(msg.err)
		}
		if msg.finished && len(m.queue) > 0 {
			m.failures = 0
			return m, m.trackFinished()
		}
	}
	return m, nil
}

func (m model) View() tea.View {
	width, height := m.width, m.height
	if width <= 0 {
		width = defaultWidth
	}
	if height <= 0 {
		height = defaultHeight
	}

	query := m.query
	if m.typing {
		query += "█"
	}
	header := headerStyle.Width(width - 2).Render(fmt.Sprintf("iml  [%s]  %s   repeat:%s shuffle:%v", m.scope, query, m.repeat, m.shuffle))
	status := statusStyle.Width(width - 2).Render(truncate(m.status, width-2))
	help := dimStyle.Render("tab or /song /album /artist /playlist: scope  enter: play  esc: controls  /: search")
	if !m.typing {
		help = dimStyle.Render("/: search  enter: play  space: pause  n: next  l: like  +/-: volume  r: repeat  s: shuffle  q: quit")
	}

	// Results get whatever rows are left once the header, status and help
	// bars (plus their blank-line spacers) are accounted for.
	maxRows := height - 6
	if maxRows < 1 {
		maxRows = 1
	}
	shown := m.results
	var more string
	if len(shown) > maxRows {
		shown = shown[:maxRows]
		more = dimStyle.Render(fmt.Sprintf("  … %d more", len(m.results)-maxRows)) + "\n"
	}

	var list strings.Builder
	for i, r := range shown {
		line := truncate(fmt.Sprintf("[%-8s] %s  (%s)", r.kind, r.title, r.subtitle), width-4)
		if i == m.cursor {
			list.WriteString(selectedStyle.Width(width - 2).Render("> " + line))
		} else {
			list.WriteString("  " + line)
		}
		list.WriteString("\n")
	}
	list.WriteString(more)

	view := tea.NewView(lipgloss.JoinVertical(lipgloss.Left, header, "", list.String(), status, help))
	view.AltScreen = true
	return view
}

// version is stamped at build time via -ldflags "-X main.version=...".
var version = "dev"

// session is what's persisted to ~/.immerle/config.json: the server and the
// device-session JWT from the last login, so it only runs again once the
// token expires (there's no refresh endpoint -- a fresh login is how you get
// a new one).
type session struct {
	Server string `json:"server"`
	Token  string `json:"token"`
}

func configPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".immerle", "config.json"), nil
}

func loadSession() (session, bool) {
	path, err := configPath()
	if err != nil {
		return session{}, false
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return session{}, false
	}
	var s session
	if err := json.Unmarshal(data, &s); err != nil {
		return session{}, false
	}
	return s, s.Server != "" && s.Token != ""
}

// saveSession writes the config 0600: it holds a live auth token.
func saveSession(s session) error {
	path, err := configPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// loginInput is what promptLogin collects -- only Password never gets
// persisted (session stores the resulting token instead).
type loginInput struct {
	Server   string
	Username string
	Password string
}

// promptLogin asks for username/password, and for the server URL too unless
// defaultServer is already known (a re-login after the saved token expired).
func promptLogin(defaultServer string) (loginInput, error) {
	reader := bufio.NewReader(os.Stdin)

	server := defaultServer
	if server == "" {
		fmt.Print("server URL: ")
		line, err := reader.ReadString('\n')
		if err != nil {
			return loginInput{}, err
		}
		server = strings.TrimSpace(line)
	}

	fmt.Print("username: ")
	user, err := reader.ReadString('\n')
	if err != nil {
		return loginInput{}, err
	}

	fmt.Print("password: ")
	passBytes, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Println()
	if err != nil {
		return loginInput{}, err
	}

	return loginInput{
		Server:   server,
		Username: strings.TrimSpace(user),
		Password: string(passBytes),
	}, nil
}

// login prompts for credentials (pre-filling the server when already known),
// authenticates and persists the resulting token. The network timeout is
// created here, after promptLogin returns -- it must not start ticking while
// still waiting on the human to type, or a careful password entry can burn
// through the whole budget before the request is even sent.
func login(defaultServer string) (*Client, error) {
	in, err := promptLogin(defaultServer)
	if err != nil {
		return nil, fmt.Errorf("input error: %w", err)
	}
	client := NewClient(in.Server)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := client.Login(ctx, in.Username, in.Password); err != nil {
		return nil, fmt.Errorf("login failed: %w", err)
	}
	if err := saveSession(session{Server: in.Server, Token: client.token}); err != nil {
		fmt.Fprintln(os.Stderr, "warning: could not save session:", err)
	}
	return client, nil
}

func logout() {
	path, err := configPath()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		fmt.Fprintln(os.Stderr, "logout failed:", err)
		os.Exit(1)
	}
	fmt.Println("logged out")
}

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "version", "--version", "-v":
			fmt.Println("iml", version)
			return
		case "logout":
			logout()
			return
		}
	}

	var client *Client
	if sess, ok := loadSession(); ok {
		client = NewClient(sess.Server)
		client.token = sess.Token
		meCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err := client.Me(meCtx)
		cancel()
		switch {
		case err == nil:
			// saved token still valid
		case errors.Is(err, ErrUnauthorized):
			client, err = login(sess.Server)
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
		default:
			fmt.Fprintln(os.Stderr, "connection failed:", err)
			os.Exit(1)
		}
	} else {
		var err error
		client, err = login("")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	var program *tea.Program
	player, err := NewPlayer(func(msg playerMsg) {
		if program != nil {
			program.Send(msg)
		}
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "audio init failed:", err)
		os.Exit(1)
	}

	program = tea.NewProgram(initialModel(client, player))
	if _, err := program.Run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
