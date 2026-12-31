package core

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-ldap/ldap/v3"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

// ldapBindTTL caps how long a successful LDAP bind is trusted without re-binding.
// Subsonic clients (password mode) send credentials on every request, so without
// this each API call would hit the directory; 5 minutes bounds the staleness of
// a password change against that load.
const ldapBindTTL = 5 * time.Minute

// ldapCacheMax bounds the bind cache so a stream of distinct username+password
// attempts (including failed guesses that reach a successful bind) can't grow the
// map without limit. When full, store sweeps expired entries and, if still at
// capacity, evicts an arbitrary (map-random) live one.
const ldapCacheMax = 1024

// ldapConfig provides the live LDAP settings (read on each login so admin edits
// in the UI apply without a restart). Implemented by *SettingsService.
type ldapConfig interface {
	LDAPConfig() models.LDAPRuntime
}

// ldapAuth authenticates users via a direct LDAP simple bind: it binds as the
// user with a DN built from a template (no service account / search). On the
// first successful bind the user is provisioned locally, because FK relations
// (playlists, scrobbles, devices) need a users row.
//
// ponytail: simple-bind only. Add a search-then-bind path if your directory
// can't express the bind DN as a single template.
type ldapAuth struct {
	cfg ldapConfig

	mu    sync.Mutex
	cache map[string]time.Time // sha256(user\x00password) -> bind expiry
}

// authenticate binds to LDAP as username/password and returns the local user,
// creating it on first successful login. Returns ErrUnauthorized when LDAP is
// disabled/misconfigured or the bind fails (fail closed). A successful bind is
// cached for ldapBindTTL so repeated Subsonic calls don't re-hit the directory.
func (l *ldapAuth) authenticate(ctx context.Context, a *AuthService, username, password string) (models.User, error) {
	c := l.cfg.LDAPConfig()
	// Enabled/config is checked before the cache so toggling LDAP off in the UI
	// takes effect immediately (cached binds are never served while disabled).
	if !c.Enabled || c.URL == "" || c.BindDNTemplate == "" || password == "" {
		return models.User{}, ErrUnauthorized
	}
	key := bindKey(username, password)
	if l.cached(key) {
		u, err := a.users.GetByUsername(ctx, username)
		if err == nil && !a.ldapProvisioned(u) {
			return models.User{}, ErrUnauthorized
		}
		return u, err
	}

	conn, err := dialLDAP(c.URL)
	if err != nil {
		return models.User{}, ErrUnauthorized
	}
	defer func() { _ = conn.Close() }()
	dn := fmt.Sprintf(c.BindDNTemplate, ldap.EscapeDN(username))
	if err := conn.Bind(dn, password); err != nil {
		return models.User{}, ErrUnauthorized
	}
	// Bind succeeded: the directory vouched for the password. Reuse or create.
	u, err := a.users.GetByUsername(ctx, username)
	if errors.Is(err, persistence.ErrNotFound) {
		// JIT-provision with a random, unusable local password so the local
		// compare path can never authenticate this account.
		var b [ldapPasswordLen / 2]byte
		if _, err := rand.Read(b[:]); err != nil {
			return models.User{}, err
		}
		u, err = a.CreateUser(ctx, username, hex.EncodeToString(b[:]), "", username, false)
	}
	if err != nil {
		return models.User{}, err
	}
	// A directory entry must not open a local account that happens to share its
	// name, least of all an administrator's.
	if !a.ldapProvisioned(u) {
		slog.Warn("ldap: login refused, a local account has the same username", "username", username)
		return models.User{}, ErrUnauthorized
	}
	l.store(key)
	return u, nil
}

// ldapPasswordLen is the length of the random hex password given to provisioned
// accounts.
const ldapPasswordLen = 64

// ldapProvisioned reports whether u was created by an LDAP login: it still has the
// random password set at that moment, which nobody knows. Giving the account a
// password of its own turns it into a local one.
func (a *AuthService) ldapProvisioned(u models.User) bool {
	stored, err := a.box.Decrypt(u.PasswordHash)
	if err != nil || len(stored) != ldapPasswordLen {
		return false
	}
	_, err = hex.DecodeString(stored)
	return err == nil
}

// dialLDAP connects to the directory. A plain ldap:// connection is upgraded with
// StartTLS when the server supports it; otherwise it stays in clear, which only
// suits a trusted network.
func dialLDAP(rawURL string) (*ldap.Conn, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, err
	}
	conn, err := ldap.DialURL(rawURL)
	if err != nil || !strings.EqualFold(u.Scheme, "ldap") {
		return conn, err
	}
	err = conn.StartTLS(&tls.Config{ServerName: u.Hostname(), MinVersion: tls.VersionTLS12})
	if err == nil {
		return conn, nil
	}
	_ = conn.Close()
	slog.Warn("ldap: passwords are sent in clear to the directory, use an ldaps:// URL", "error", err)
	return ldap.DialURL(rawURL)
}

// bindKey hashes the credentials so plaintext passwords never sit in the cache
// map. A changed password yields a different key, so it can't be served stale.
func bindKey(username, password string) string {
	h := sha256.Sum256([]byte(username + "\x00" + password))
	return string(h[:])
}

// cached reports whether key has a live (non-expired) bind, pruning it if stale.
func (l *ldapAuth) cached(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	exp, ok := l.cache[key]
	if !ok {
		return false
	}
	if time.Now().After(exp) {
		delete(l.cache, key)
		return false
	}
	return true
}

func (l *ldapAuth) store(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.cache == nil {
		l.cache = make(map[string]time.Time)
	}
	if len(l.cache) >= ldapCacheMax {
		now := time.Now()
		for k, exp := range l.cache {
			if now.After(exp) {
				delete(l.cache, k)
			}
		}
		for k := range l.cache {
			if len(l.cache) < ldapCacheMax {
				break
			}
			delete(l.cache, k)
		}
	}
	l.cache[key] = time.Now().Add(ldapBindTTL)
}
