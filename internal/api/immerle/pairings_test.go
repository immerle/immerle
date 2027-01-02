package immerle

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	chi "github.com/go-chi/chi/v5"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/testutil"
)

// lockedBuffer collects the server logs; the handler writes from other goroutines.
type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// newPairingEnv is newEnv with the logs captured.
func newPairingEnv(t *testing.T) (*httptest.Server, *lockedBuffer) {
	store := testutil.NewStore(t)
	auth, _ := core.NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	for _, u := range []string{"alice", "bob"} {
		if _, err := auth.CreateUser(context.Background(), u, u+"pw", "", "", false); err != nil {
			t.Fatal(err)
		}
	}
	logs := &lockedBuffer{}
	logger := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	h := NewHandler(Deps{Services: core.NewServices(store, core.ServiceOptions{Auth: auth, Logger: logger}), Auth: auth, Users: store.Users, Logger: logger})
	mux := chi.NewRouter()
	h.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, logs
}

func TestPairingFlow(t *testing.T) {
	srv, logs := newPairingEnv(t)
	alice, bob := login(t, srv, "alice"), login(t, srv, "bob")

	if code := doStatus(t, srv, http.MethodPost, "/auth/pairings", "", nil); code != http.StatusUnauthorized {
		t.Fatalf("create without a token: %d", code)
	}
	resp := do(t, srv, http.MethodPost, "/auth/pairings", alice, nil)
	if resp.StatusCode != http.StatusCreated || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("create: %d, Cache-Control %q", resp.StatusCode, resp.Header.Get("Cache-Control"))
	}
	resp.Body.Close()
	_, p := doMap(t, srv, http.MethodPost, "/auth/pairings", alice, nil)
	id, code := p["id"].(string), p["code"].(string)
	if p["username"] != "alice" || id == "" || code == "" || p["expiresAt"] == nil {
		t.Fatalf("unexpected pairing %+v", p)
	}

	if status := doStatus(t, srv, http.MethodGet, "/auth/pairings/"+id, "", nil); status != http.StatusUnauthorized {
		t.Fatalf("status without a token: %d", status)
	}
	if status := doStatus(t, srv, http.MethodGet, "/auth/pairings/"+id, bob, nil); status != http.StatusNotFound {
		t.Fatalf("another user's pairing: %d", status)
	}
	if status, st := doMap(t, srv, http.MethodGet, "/auth/pairings/"+id, alice, nil); status != http.StatusOK || st["status"] != "pending" {
		t.Fatalf("pending status: %d %+v", status, st)
	}

	resp = do(t, srv, http.MethodPost, "/auth/pairings/redeem", "", map[string]any{"code": code, "device": "Pixel"})
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("redeem Cache-Control %q", resp.Header.Get("Cache-Control"))
	}
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("redeem: %d", resp.StatusCode)
	}
	red := decodeMap(t, resp)
	token, tokenID := red["token"].(string), red["id"].(string)
	if red["username"] != "alice" || !strings.HasPrefix(token, "gsk_") || tokenID == "" {
		t.Fatalf("unexpected redeem answer %+v", red)
	}
	if status, me := doMap(t, srv, http.MethodGet, "/me", token, nil); status != http.StatusOK || me["username"] != "alice" {
		t.Fatalf("/me with the new token: %d %+v", status, me)
	}
	_, tokens := doArr(t, srv, http.MethodGet, "/tokens", alice, nil)
	found := false
	for _, raw := range tokens {
		tok := raw.(map[string]any)
		found = found || (tok["id"] == tokenID && tok["isDevice"] == true && tok["name"] == "Pixel")
	}
	if !found {
		t.Fatalf("new device not listed: %+v", tokens)
	}
	if status, st := doMap(t, srv, http.MethodGet, "/auth/pairings/"+id, alice, nil); status != http.StatusOK ||
		st["status"] != "redeemed" || st["deviceId"] != tokenID || st["deviceName"] != "Pixel" {
		t.Fatalf("redeemed status: %d %+v", status, st)
	}

	// A used code and a wrong one get the very same answer.
	used := do(t, srv, http.MethodPost, "/auth/pairings/redeem", "", map[string]any{"code": code})
	wrong := do(t, srv, http.MethodPost, "/auth/pairings/redeem", "", map[string]any{"code": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"})
	usedBody, wrongBody := readAll(t, used), readAll(t, wrong)
	if used.StatusCode != http.StatusUnauthorized || used.StatusCode != wrong.StatusCode || usedBody != wrongBody ||
		!strings.Contains(usedBody, "invalid_pairing_code") {
		t.Fatalf("used %d %s vs wrong %d %s", used.StatusCode, usedBody, wrong.StatusCode, wrongBody)
	}

	if strings.Contains(logs.String(), code) {
		t.Fatal("the pairing code was written to the logs")
	}
	if !strings.Contains(logs.String(), "device signed in with a pairing code") {
		t.Fatalf("the sign-in was not logged:\n%s", logs.String())
	}
}

func TestDevicePairingAdvertised(t *testing.T) {
	srv, _ := newEnv(t)
	_, body := doMap(t, srv, http.MethodGet, "/capabilities", "", nil)
	caps, _ := body["capabilities"].(map[string]any)
	if _, ok := caps["devicePairing"]; !ok {
		t.Fatalf("devicePairing not advertised: %+v", caps)
	}
}

func decodeMap(t *testing.T, resp *http.Response) map[string]any {
	t.Helper()
	defer resp.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func readAll(t *testing.T, resp *http.Response) string {
	t.Helper()
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}
