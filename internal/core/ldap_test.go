package core

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/testutil"
)

// stubLDAPConfig is a fixed LDAPRuntime provider for tests.
type stubLDAPConfig models.LDAPRuntime

func (s stubLDAPConfig) LDAPConfig() models.LDAPRuntime { return models.LDAPRuntime(s) }

func TestLDAPAuthFailsClosed(t *testing.T) {
	cases := map[string]models.LDAPRuntime{
		"disabled":     {Enabled: false, URL: "ldap://127.0.0.1:1", BindDNTemplate: "uid=%s,dc=x"},
		"missing url":  {Enabled: true, BindDNTemplate: "uid=%s,dc=x"},
		"missing tmpl": {Enabled: true, URL: "ldap://127.0.0.1:1"},
		"unreachable":  {Enabled: true, URL: "ldap://127.0.0.1:1", BindDNTemplate: "uid=%s,dc=x"},
	}
	for name, cfg := range cases {
		l := &ldapAuth{cfg: stubLDAPConfig(cfg)}
		// a is nil: a disabled/failed path must return before touching the user
		// store, so it must never provision or panic.
		if _, err := l.authenticate(context.Background(), nil, "alice", "pw"); !errors.Is(err, ErrUnauthorized) {
			t.Errorf("%s: want ErrUnauthorized, got %v", name, err)
		}
	}
	// Empty password is rejected before any dial.
	l := &ldapAuth{cfg: stubLDAPConfig(models.LDAPRuntime{Enabled: true, URL: "ldap://127.0.0.1:1", BindDNTemplate: "uid=%s,dc=x"})}
	if _, err := l.authenticate(context.Background(), nil, "alice", ""); !errors.Is(err, ErrUnauthorized) {
		t.Errorf("empty password: want ErrUnauthorized, got %v", err)
	}
}

func TestLDAPBindCache(t *testing.T) {
	l := &ldapAuth{}
	k := bindKey("alice", "pw")

	if l.cached(k) {
		t.Fatal("empty cache should miss")
	}
	l.store(k)
	if !l.cached(k) {
		t.Fatal("freshly stored bind should hit")
	}
	// A different password is a different key, never served from cache.
	if l.cached(bindKey("alice", "other")) {
		t.Fatal("changed password must not hit cache")
	}
	// Expired entries miss and are pruned.
	l.cache[k] = time.Now().Add(-time.Second)
	if l.cached(k) {
		t.Fatal("expired bind should miss")
	}
	if _, ok := l.cache[k]; ok {
		t.Fatal("expired bind should be pruned")
	}
}

// fakeLDAP is a directory without StartTLS that accepts every bind.
func fakeLDAP(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = c.Close() }()
				buf := make([]byte, 1024)
				for {
					// Message: 0x30 len 0x02 0x01 id op ...; the response tag is op+1.
					n, err := c.Read(buf)
					if err != nil || n < 6 {
						return
					}
					code := byte(0) // success
					switch buf[5] {
					case 0x60: // bind
					case 0x77: // extended request (StartTLS)
						code = 2 // protocolError
					default:
						return
					}
					_, _ = c.Write([]byte{0x30, 0x0c, 0x02, 0x01, buf[4], buf[5] + 1, 0x07, 0x0a, 0x01, code, 0x04, 0x00, 0x04, 0x00})
				}
			}()
		}
	}()
	return "ldap://" + ln.Addr().String()
}

func TestLDAPNeverOpensLocalAccount(t *testing.T) {
	store := testutil.NewStore(t)
	auth, err := NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	if err != nil {
		t.Fatal(err)
	}
	auth.WithLDAP(stubLDAPConfig{Enabled: true, URL: fakeLDAP(t), BindDNTemplate: "uid=%s,dc=x"})
	ctx := context.Background()
	if _, err := auth.CreateUser(ctx, "admin", "local-password", "", "", true); err != nil {
		t.Fatal(err)
	}
	login := func(user, password string) error {
		_, err := auth.Authenticate(ctx, Credentials{Username: user, Password: password})
		return err
	}

	if err := login("admin", "directory-password"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("the directory opened the local admin account: %v", err)
	}
	if err := login("admin", "local-password"); err != nil {
		t.Fatalf("local login: %v", err)
	}
	// A directory user is created on the first login, then found again, with the
	// bind cache and without it.
	for range 2 {
		if err := login("alice", "directory-password"); err != nil {
			t.Fatalf("ldap login: %v", err)
		}
	}
	auth.ldap.cache = nil
	if err := login("alice", "directory-password"); err != nil {
		t.Fatalf("ldap login after the cache expired: %v", err)
	}
	// Once alice has a password of her own, a cached bind no longer opens it.
	u, err := store.Users.GetByUsername(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if err := auth.SetPassword(ctx, u.ID, "local-password"); err != nil {
		t.Fatal(err)
	}
	if err := login("alice", "directory-password"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("want ErrUnauthorized, got %v", err)
	}
}
