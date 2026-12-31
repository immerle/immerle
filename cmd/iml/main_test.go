package main

import (
	"errors"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func press(m model, keys ...string) model {
	for _, k := range keys {
		msg := tea.KeyPressMsg{Code: []rune(k)[0], Text: k}
		if k == "esc" {
			msg = tea.KeyPressMsg{Code: tea.KeyEsc}
		}
		next, _ := m.Update(msg)
		m = next.(model)
	}
	return m
}

func TestSearchBarTakesEveryLetterWhileTyping(t *testing.T) {
	m := model{typing: true, queue: []Song{{ID: "1"}}, client: &Client{}}
	m = press(m, "q", "n", "r", "s")
	if m.query != "qnrs" || m.repeat != repeatOff || m.shuffle {
		t.Fatalf("typing mode: query=%q repeat=%v shuffle=%v", m.query, m.repeat, m.shuffle)
	}

	m = press(m, "esc", "r", "/", "x")
	if m.repeat == repeatOff || m.query != "qnrsx" || !m.typing {
		t.Fatalf("controls then search: query=%q repeat=%v typing=%v", m.query, m.repeat, m.typing)
	}
}

func TestSpaceAndPasteGoToTheSearchBar(t *testing.T) {
	m := press(model{typing: true, client: &Client{}}, "a", " ")
	next, _ := m.Update(tea.PasteMsg{Content: "b\nc"})
	if m = next.(model); m.query != "a b c" {
		t.Fatalf("query=%q", m.query)
	}
}

func TestMatchesLiked(t *testing.T) {
	for _, q := range []string{"j'aime", "J'ai", "liked", "fav"} {
		if !matchesLiked(q) {
			t.Errorf("%q should match the liked songs", q)
		}
	}
	if matchesLiked("rap fr") {
		t.Error("rap fr should not match the liked songs")
	}
}

func TestFailedTrackSkipsInsteadOfStoppingTheQueue(t *testing.T) {
	m := model{client: &Client{}, queue: []Song{{ID: "1"}, {ID: "2"}}, repeat: repeatAll, playing: true}
	next, cmd := m.Update(streamReadyMsg{pos: 0, err: errors.New("404")})
	m = next.(model)
	if m.queuePos != 1 || cmd == nil {
		t.Fatalf("first failure should move on to track 2: pos=%d cmd=%v", m.queuePos, cmd)
	}

	if next, _ = m.Update(streamReadyMsg{pos: 0, err: errors.New("late")}); next.(model).queuePos != 1 {
		t.Fatal("a stale result for an already skipped track must be ignored")
	}

	next, cmd = m.Update(streamReadyMsg{pos: 1, err: errors.New("404")})
	m = next.(model)
	if cmd != nil || m.playing {
		t.Fatalf("every track failed, repeat-all must not loop: cmd=%v playing=%v", cmd, m.playing)
	}
}
