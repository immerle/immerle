package core

import (
	"errors"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// ErrTooManyAttempts is returned when a username or client IP has failed to
// log in too often recently. It wraps ErrUnauthorized so callers that only
// check for bad credentials keep rejecting the request.
var ErrTooManyAttempts = errors.Join(ErrUnauthorized, errors.New("too many failed login attempts"))

const (
	// loginMaxFailures is the budget of one client on one account.
	loginMaxFailures = 10
	// loginMaxFailuresIP is the budget of one client over all accounts. It is
	// higher because a household or a company often shares one address.
	loginMaxFailuresIP = 50
	// loginMaxFailuresUser is the budget of one account over all clients. Past it,
	// only the clients that recently signed in to that account may still try.
	loginMaxFailuresUser = 100
	loginWindow          = 15 * time.Minute
	loginKnownTTL        = 30 * 24 * time.Hour
	// loginMaxEntries bounds the tracker's memory under a flood of distinct
	// usernames/IPs; expired entries are swept once it is exceeded.
	loginMaxEntries = 10000
)

// loginLimiter counts failed password logins in a fixed window, per client and
// account, per client, and per account. An account is never locked for the
// clients it is normally used from, so nobody can lock its owner out.
type loginLimiter struct {
	mu      sync.Mutex
	now     func() time.Time
	entries map[string]*loginEntry
	// known holds the last successful login per client and account.
	known map[string]time.Time
}

type loginEntry struct {
	failures int
	start    time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{now: time.Now, entries: map[string]*loginEntry{}, known: map[string]time.Time{}}
}

// loginAttempt identifies who tries to log in to what.
type loginAttempt struct{ pair, ip, user string }

func newLoginAttempt(username, remoteIP string) loginAttempt {
	user := strings.ToLower(username)
	// One IPv6 customer owns at least a /64, so count it as one client.
	if ip, err := netip.ParseAddr(remoteIP); err == nil && ip.Is6() && !ip.Is4In6() {
		if p, err := ip.WithZone("").Prefix(64); err == nil {
			remoteIP = p.String()
		}
	}
	return loginAttempt{pair: "p:" + remoteIP + "|" + user, ip: "ip:" + remoteIP, user: "u:" + user}
}

// blocked reports whether the attempt has exhausted one of its budgets.
func (l *loginLimiter) blocked(a loginAttempt) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	spent := func(key string, budget int) bool {
		e, ok := l.entries[key]
		return ok && now.Sub(e.start) < loginWindow && e.failures >= budget
	}
	if spent(a.pair, loginMaxFailures) || spent(a.ip, loginMaxFailuresIP) {
		return true
	}
	last, known := l.known[a.pair]
	return spent(a.user, loginMaxFailuresUser) && (!known || now.Sub(last) >= loginKnownTTL)
}

func (l *loginLimiter) fail(a loginAttempt) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.entries) >= loginMaxEntries {
		for k, e := range l.entries {
			if now.Sub(e.start) >= loginWindow {
				delete(l.entries, k)
			}
		}
	}
	for _, k := range []string{a.pair, a.ip, a.user} {
		e, ok := l.entries[k]
		if !ok || now.Sub(e.start) >= loginWindow {
			e = &loginEntry{start: now}
			l.entries[k] = e
		}
		e.failures++
	}
}

// succeed clears the client's failures on that account and remembers the client.
// The other counters are kept, so one valid account cannot be used to reset the
// budget while spraying others.
func (l *loginLimiter) succeed(a loginAttempt) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	delete(l.entries, a.pair)
	if len(l.known) >= loginMaxEntries {
		for k, t := range l.known {
			if now.Sub(t) >= loginKnownTTL {
				delete(l.known, k)
			}
		}
	}
	l.known[a.pair] = now
}
