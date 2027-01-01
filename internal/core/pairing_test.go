package core

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

// newPairingAuth returns an AuthService with alice, and a fake clock to move.
func newPairingAuth(t *testing.T) (*AuthService, *persistence.Store, models.User, func(time.Duration)) {
	t.Helper()
	store := testutil.NewStore(t)
	auth, err := NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	if err != nil {
		t.Fatal(err)
	}
	alice, err := auth.CreateUser(context.Background(), "alice", "alicepw", "", "", false)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	auth.pairings.now = func() time.Time { return now }
	return auth, store, alice, func(d time.Duration) { now = now.Add(d) }
}

func mustPair(t *testing.T, auth *AuthService, u models.User) Pairing {
	t.Helper()
	p, err := auth.CreatePairing(u)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestPairingRedeem(t *testing.T) {
	auth, _, alice, advance := newPairingAuth(t)
	ctx := context.Background()

	p := mustPair(t, auth, alice)
	if p.Username != "alice" || len(p.Code) < 40 {
		t.Fatalf("unexpected pairing %+v", p)
	}
	if st, err := auth.PairingStatus(p.ID, alice.ID); err != nil || st.Redeemed {
		t.Fatalf("want pending, got %+v %v", st, err)
	}

	secret, tok, user, err := auth.RedeemPairing(ctx, p.Code, "Pixel")
	if err != nil {
		t.Fatal(err)
	}
	if user.ID != alice.ID || !tok.IsDevice || tok.Name != "Pixel" {
		t.Fatalf("unexpected token %+v for %s", tok, user.Username)
	}
	if got, err := auth.Authenticate(ctx, Credentials{APIToken: secret}); err != nil || got.ID != alice.ID {
		t.Fatalf("redeemed token does not work: %v", err)
	}
	st, err := auth.PairingStatus(p.ID, alice.ID)
	if err != nil || !st.Redeemed || st.DeviceID != tok.ID || st.DeviceName != "Pixel" {
		t.Fatalf("want redeemed by the new token, got %+v %v", st, err)
	}

	if _, _, _, err := auth.RedeemPairing(ctx, p.Code, "Pixel"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("second use: want ErrUnauthorized, got %v", err)
	}
	for _, code := range []string{"", "nope", strings.Repeat("a", 4096)} {
		if _, _, _, err := auth.RedeemPairing(ctx, code, "x"); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("code %.10q: want ErrUnauthorized, got %v", code, err)
		}
	}

	expired := mustPair(t, auth, alice)
	advance(pairingTTL)
	if _, _, _, err := auth.RedeemPairing(ctx, expired.Code, "x"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expired: want ErrUnauthorized, got %v", err)
	}
	if _, err := auth.PairingStatus(expired.ID, alice.ID); !errors.Is(err, persistence.ErrNotFound) {
		t.Fatalf("expired status: want ErrNotFound, got %v", err)
	}
}

func TestPairingStatusIsOwnerOnly(t *testing.T) {
	auth, _, alice, _ := newPairingAuth(t)
	bob, _ := auth.CreateUser(context.Background(), "bob", "bobpw", "", "", false)
	p := mustPair(t, auth, alice)
	if _, err := auth.PairingStatus(p.ID, bob.ID); !errors.Is(err, persistence.ErrNotFound) {
		t.Fatalf("want ErrNotFound for another user, got %v", err)
	}
}

func TestPairingRotation(t *testing.T) {
	auth, _, alice, advance := newPairingAuth(t)
	ctx := context.Background()

	first := mustPair(t, auth, alice)
	advance(2 * time.Minute)
	second := mustPair(t, auth, alice)
	// The code shown just before the rotation still works, and voids the new one.
	if _, _, _, err := auth.RedeemPairing(ctx, first.Code, "a"); err != nil {
		t.Fatalf("previous code: %v", err)
	}
	if _, _, _, err := auth.RedeemPairing(ctx, second.Code, "b"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("the other code must be voided, got %v", err)
	}
	if _, err := auth.PairingStatus(second.ID, alice.ID); !errors.Is(err, persistence.ErrNotFound) {
		t.Fatalf("voided code status: want ErrNotFound, got %v", err)
	}

	// A third code drops the oldest.
	a, b, c := mustPair(t, auth, alice), mustPair(t, auth, alice), mustPair(t, auth, alice)
	if _, _, _, err := auth.RedeemPairing(ctx, a.Code, "a"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("oldest of three must be dropped, got %v", err)
	}
	if _, err := auth.PairingStatus(b.ID, alice.ID); err != nil {
		t.Fatalf("second of three must stay: %v", err)
	}
	if _, _, _, err := auth.RedeemPairing(ctx, c.Code, "c"); err != nil {
		t.Fatalf("newest code: %v", err)
	}
	// Another user's codes are not affected.
	bob, _ := auth.CreateUser(ctx, "bob", "bobpw", "", "", false)
	bobs := mustPair(t, auth, bob)
	mustPair(t, auth, alice)
	mustPair(t, auth, alice)
	if _, _, _, err := auth.RedeemPairing(ctx, bobs.Code, "b"); err != nil {
		t.Fatalf("bob's code: %v", err)
	}
}

func TestPairingConcurrentRedeem(t *testing.T) {
	auth, _, alice, _ := newPairingAuth(t)
	p := mustPair(t, auth, alice)
	var wg sync.WaitGroup
	var mu sync.Mutex
	wins := 0
	for range 8 {
		wg.Go(func() {
			if _, _, _, err := auth.RedeemPairing(context.Background(), p.Code, "x"); err == nil {
				mu.Lock()
				wins++
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	if wins != 1 {
		t.Fatalf("want exactly one token, got %d", wins)
	}
}

// Signing out everywhere must also void pending codes, including one redeemed
// at the same moment: either the redemption is refused or its token revoked.
func TestPairingVoidedByRevocations(t *testing.T) {
	ctx := context.Background()
	cases := map[string]func(*AuthService, models.User) error{
		"password": func(a *AuthService, u models.User) error { return a.SetPassword(ctx, u.ID, "newpassword") },
		"token": func(a *AuthService, u models.User) error {
			_, tok, err := a.CreateAPIToken(ctx, u.ID, "cli", nil, false)
			if err != nil {
				return err
			}
			_, err = a.RevokeAPIToken(ctx, tok.ID, u.ID)
			return err
		},
		"device": func(a *AuthService, u models.User) error {
			_, dev, err := a.IssueDeviceToken(ctx, Credentials{Username: u.Username, Password: "alicepw"}, "web", 0)
			if err != nil {
				return err
			}
			_, err = a.RevokeDevice(ctx, dev.ID, u.ID)
			return err
		},
	}
	for name, revoke := range cases {
		t.Run(name, func(t *testing.T) {
			auth, _, alice, _ := newPairingAuth(t)
			p := mustPair(t, auth, alice)
			if err := revoke(auth, alice); err != nil {
				t.Fatal(err)
			}
			if _, _, _, err := auth.RedeemPairing(ctx, p.Code, "x"); !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("want ErrUnauthorized after revocation, got %v", err)
			}
		})
	}
	t.Run("password, concurrently", func(t *testing.T) {
		for range 10 {
			auth, _, alice, _ := newPairingAuth(t)
			p := mustPair(t, auth, alice)
			var secret string
			var redeemErr error
			var wg sync.WaitGroup
			wg.Go(func() { secret, _, _, redeemErr = auth.RedeemPairing(ctx, p.Code, "x") })
			wg.Go(func() {
				if err := auth.SetPassword(ctx, alice.ID, "newpassword"); err != nil {
					t.Error(err)
				}
			})
			wg.Wait()
			if redeemErr == nil {
				if _, err := auth.Authenticate(ctx, Credentials{APIToken: secret}); err == nil {
					t.Fatal("a token redeemed during a password change survived it")
				}
			}
		}
	})
}

func TestPairingDeletedUser(t *testing.T) {
	auth, store, alice, _ := newPairingAuth(t)
	p := mustPair(t, auth, alice)
	if err := store.Users.Delete(context.Background(), alice.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := auth.RedeemPairing(context.Background(), p.Code, "x"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("want ErrUnauthorized for a deleted user, got %v", err)
	}
}

func TestPairingLDAPUser(t *testing.T) {
	auth, _, _, _ := newPairingAuth(t)
	auth.WithLDAP(stubLDAPConfig{Enabled: true, URL: fakeLDAP(t), BindDNTemplate: "uid=%s,dc=x"})
	ctx := context.Background()
	carol, err := auth.Authenticate(ctx, Credentials{Username: "carol", Password: "directory-password"})
	if err != nil {
		t.Fatal(err)
	}
	secret, _, _, err := auth.RedeemPairing(ctx, mustPair(t, auth, carol).Code, "phone")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := auth.Authenticate(ctx, Credentials{APIToken: secret}); err != nil || got.ID != carol.ID {
		t.Fatalf("directory user's device token: %v", err)
	}
}

func TestNormalizeDeviceName(t *testing.T) {
	cases := map[string]string{
		"  Pixel 8  ":           "Pixel 8",
		"evil\u202eenoh\x00P\n": "evilenohP",
		"":                      "",
		strings.Repeat("é", 70): strings.Repeat("é", maxDeviceNameLen),
	}
	for in, want := range cases {
		if got := NormalizeDeviceName(in); got != want {
			t.Errorf("NormalizeDeviceName(%q) = %q, want %q", in, got, want)
		}
	}
}
