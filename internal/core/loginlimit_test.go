package core

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/testutil"
)

func TestAuthenticateThrottlesBruteForce(t *testing.T) {
	store := testutil.NewStore(t)
	auth, err := NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	auth.limiter.now = func() time.Time { return now }
	ctx := context.Background()
	if _, err := auth.CreateUser(ctx, "alice", "s3cret", "", "", false); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.CreateUser(ctx, "bob", "hunter2", "", "", false); err != nil {
		t.Fatal(err)
	}

	login := func(user, password, ip string) error {
		_, err := auth.Authenticate(ctx, Credentials{Username: user, Password: password, RemoteIP: ip})
		return err
	}
	if err := login("alice", "s3cret", "5.5.5.5"); err != nil { // alice's usual client
		t.Fatal(err)
	}

	for range loginMaxFailures {
		if err := login("alice", "wrong", "1.2.3.4"); errors.Is(err, ErrTooManyAttempts) {
			t.Fatal("throttled before reaching the failure budget")
		}
	}
	// That client is locked out of the account, whatever the case, and nobody else is.
	if err := login("ALICE", "s3cret", "1.2.3.4"); !errors.Is(err, ErrTooManyAttempts) || !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("want ErrTooManyAttempts for the client, got %v", err)
	}
	if err := login("alice", "s3cret", "9.9.9.9"); err != nil {
		t.Fatalf("one client locked the account for the others: %v", err)
	}

	// Spraying accounts exhausts the client's own budget.
	for i := range loginMaxFailuresIP {
		_ = login(fmt.Sprintf("user%d", i), "wrong", "2.2.2.2")
	}
	if err := login("bob", "hunter2", "2.2.2.2"); !errors.Is(err, ErrTooManyAttempts) {
		t.Fatalf("want ErrTooManyAttempts for the spraying client, got %v", err)
	}
	// So does changing address within an IPv6 /64.
	for i := range loginMaxFailures {
		_ = login("bob", "wrong", fmt.Sprintf("2001:db8::%x", i+1))
	}
	if err := login("bob", "hunter2", "2001:db8::ffff"); !errors.Is(err, ErrTooManyAttempts) {
		t.Fatalf("want ErrTooManyAttempts for the IPv6 network, got %v", err)
	}

	// A distributed attack locks the account, except for its usual client.
	for i := range loginMaxFailuresUser {
		_ = login("alice", "wrong", fmt.Sprintf("10.1.0.%d", i))
	}
	if err := login("alice", "s3cret", "7.7.7.7"); !errors.Is(err, ErrTooManyAttempts) {
		t.Fatalf("want ErrTooManyAttempts for an unknown client, got %v", err)
	}
	if err := login("alice", "s3cret", "5.5.5.5"); err != nil {
		t.Fatalf("the owner is locked out: %v", err)
	}

	now = now.Add(loginWindow)
	if _, err := auth.Authenticate(ctx, Credentials{Username: "alice", Password: "s3cret", RemoteIP: "1.2.3.4"}); err != nil {
		t.Fatalf("still locked after the window: %v", err)
	}
}
