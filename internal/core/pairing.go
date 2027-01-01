package core

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

// QR login: a signed-in device asks for a one-time pairing code and shows it as a
// QR code; a phone redeems the code for its own device token. Codes live in
// memory only (a restart voids the pending ones) and are kept as SHA-256 hashes.
const (
	// pairingTTL is how long a code can be redeemed. The showing device rotates
	// it every 2 minutes, so a code scanned just before a rotation keeps at
	// least a minute.
	pairingTTL = 3 * time.Minute
	// pairingResultTTL is how long the showing device can still read the result
	// of a redeemed code.
	pairingResultTTL = 5 * time.Minute
	// pairingMaxLive is the number of pending codes per user: the displayed one
	// and the one it just replaced.
	pairingMaxLive = 2
	// maxPairingCodeLen rejects absurd input before hashing it.
	maxPairingCodeLen = 128
	maxDeviceNameLen  = 64
)

// Pairing is a freshly created pairing code. Code is only ever returned here.
type Pairing struct {
	ID        string
	Code      string
	Username  string
	ExpiresAt time.Time
}

// PairingResult is what the showing device sees of one of its codes.
type PairingResult struct {
	Redeemed   bool
	DeviceID   string
	DeviceName string
}

type pairingEntry struct {
	id, userID, hash string
	expires          time.Time
	redeemed         bool
	deviceID         string
	deviceName       string
}

// live reports whether the entry can still be redeemed (pending) or read
// (redeemed).
func (e *pairingEntry) live(now time.Time) bool {
	return now.Before(e.expires)
}

// pairings holds the pending and recently redeemed codes. Its mutex also
// serializes a redemption against the revocations of the same account (see
// AuthService.dropPairings), so a code redeemed while a password changes is
// either revoked with the other tokens or refused.
//
// ponytail: one global lock, held during the token write. Per-user locks if
// pairing or revocation traffic ever becomes significant.
type pairings struct {
	mu      sync.Mutex
	now     func() time.Time
	entries map[string]*pairingEntry // by id
}

func newPairings() *pairings {
	return &pairings{now: time.Now, entries: map[string]*pairingEntry{}}
}

// sweepLocked forgets expired entries.
func (p *pairings) sweepLocked(now time.Time) {
	for id, e := range p.entries {
		if !e.live(now) {
			delete(p.entries, id)
		}
	}
}

// dropUserLocked forgets every code of a user.
func (p *pairings) dropUserLocked(userID string) {
	for id, e := range p.entries {
		if e.userID == userID {
			delete(p.entries, id)
		}
	}
}

// CreatePairing mints a one-time code that signs a new device in to user's
// account. Creating a third pending code drops the oldest one.
func (a *AuthService) CreatePairing(user models.User) (Pairing, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return Pairing{}, err
	}
	code := base64.RawURLEncoding.EncodeToString(buf)

	p := a.pairings
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	p.sweepLocked(now)
	var pending []*pairingEntry
	for _, e := range p.entries {
		if e.userID == user.ID && !e.redeemed {
			pending = append(pending, e)
		}
	}
	for len(pending) >= pairingMaxLive {
		oldest := 0
		for i, e := range pending {
			if e.expires.Before(pending[oldest].expires) {
				oldest = i
			}
		}
		delete(p.entries, pending[oldest].id)
		pending = append(pending[:oldest], pending[oldest+1:]...)
	}
	e := &pairingEntry{id: uuid.NewString(), userID: user.ID, hash: hashToken(code), expires: now.Add(pairingTTL)}
	p.entries[e.id] = e
	return Pairing{ID: e.id, Code: code, Username: user.Username, ExpiresAt: e.expires}, nil
}

// PairingStatus reports whether one of userID's codes was redeemed, and by
// which device. An expired, unknown or foreign code is persistence.ErrNotFound.
func (a *AuthService) PairingStatus(id, userID string) (PairingResult, error) {
	p := a.pairings
	p.mu.Lock()
	defer p.mu.Unlock()
	e, ok := p.entries[id]
	if !ok || e.userID != userID || !e.live(p.now()) {
		return PairingResult{}, persistence.ErrNotFound
	}
	return PairingResult{Redeemed: e.redeemed, DeviceID: e.deviceID, DeviceName: e.deviceName}, nil
}

// RedeemPairing trades a pending code for a device token of its owner. The
// code is used up and the owner's other pending code is voided. A wrong, used
// or expired code, or a deleted owner, is ErrUnauthorized.
func (a *AuthService) RedeemPairing(ctx context.Context, code, deviceName string) (string, models.APIToken, models.User, error) {
	if code == "" || len(code) > maxPairingCodeLen {
		return "", models.APIToken{}, models.User{}, ErrUnauthorized
	}
	hash := hashToken(code)
	p := a.pairings
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	p.sweepLocked(now)
	var entry *pairingEntry
	for _, e := range p.entries {
		if !e.redeemed && e.hash == hash {
			entry = e
			break
		}
	}
	if entry == nil {
		return "", models.APIToken{}, models.User{}, ErrUnauthorized
	}
	user, err := a.users.GetByID(ctx, entry.userID)
	if err != nil {
		delete(p.entries, entry.id)
		return "", models.APIToken{}, models.User{}, ErrUnauthorized
	}
	name := NormalizeDeviceName(deviceName)
	secret, tok, err := a.CreateAPIToken(ctx, user.ID, name, nil, true)
	if err != nil {
		return "", models.APIToken{}, models.User{}, err
	}
	for id, e := range p.entries {
		if e.userID == user.ID && !e.redeemed && e != entry {
			delete(p.entries, id)
		}
	}
	entry.redeemed, entry.deviceID, entry.deviceName = true, tok.ID, name
	entry.expires = now.Add(pairingResultTTL)
	return secret, tok, user, nil
}

// dropPairings runs revoke and forgets userID's pairing codes under the pairing
// lock, so no redemption can slip between the two.
func (a *AuthService) dropPairings(userID string, revoke func() error) error {
	a.pairings.mu.Lock()
	defer a.pairings.mu.Unlock()
	a.pairings.dropUserLocked(userID)
	return revoke()
}

// NormalizeDeviceName trims a device name sent by a client, strips control and
// formatting characters (which could reorder or hide text) and caps its length.
func NormalizeDeviceName(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.In(r, unicode.Cc, unicode.Cf) {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > maxDeviceNameLen {
		name = strings.TrimSpace(string([]rune(name)[:maxDeviceNameLen]))
	}
	return name
}
