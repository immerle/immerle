// Package httputil holds small request helpers shared across the API handlers.
package httputil

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"

	"github.com/immerle/immerle/internal/lib/netguard"
)

// ValidateFetchURL rejects rawURL unless it is an http(s) URL whose host resolves
// only to routable public addresses. It guards outbound fetches of user- or
// admin-supplied URLs (podcast feeds, provider endpoints, station logos) against
// SSRF into the server's own network. It is an early check with a clear error:
// the fetch itself must go through netguard.NewClient. The returned errors are safe to surface to
// clients — they carry no resolved-address detail.
func ValidateFetchURL(ctx context.Context, rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return errors.New("invalid URL")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("URL scheme must be http or https")
	}
	host := u.Hostname()
	if host == "" {
		return errors.New("URL has no host")
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil || len(ips) == 0 {
		return errors.New("could not resolve URL host")
	}
	for _, ip := range ips {
		if addr, ok := netip.AddrFromSlice(ip.IP); !ok || !netguard.IsPublic(addr) {
			return errors.New("URL resolves to a disallowed address")
		}
	}
	return nil
}

// RealIP returns a middleware that replaces RemoteAddr with the client address
// reported by a reverse proxy. X-Forwarded-For is only read when the peer is a
// trusted proxy, from the right: each proxy appends the peer it saw, so anything
// left of the first untrusted hop may have been written by the client.
func RealIP(trusted []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if ip, ok := forwardedIP(r, trusted); ok {
				r.RemoteAddr = netip.AddrPortFrom(ip, 0).String()
			}
			next.ServeHTTP(w, r)
		})
	}
}

func forwardedIP(r *http.Request, trusted []netip.Prefix) (netip.Addr, bool) {
	isTrusted := func(ip netip.Addr) bool {
		for _, p := range trusted {
			if p.Contains(ip) {
				return true
			}
		}
		return false
	}
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil || !isTrusted(peer.Addr().Unmap().WithZone("")) {
		return netip.Addr{}, false
	}
	var client netip.Addr
	hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		ip, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil {
			break
		}
		client = ip.Unmap().WithZone("")
		if !isTrusted(client) {
			break
		}
	}
	return client, client.IsValid()
}

// ClientIP returns the client IP: the remote address without its port. Behind a
// reverse proxy, RealIP has already resolved it.
func ClientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// APITokenFromRequest extracts a personal API token / device JWT from the
// Authorization Bearer header or the apiKey parameter. r.ParseForm must have
// been called.
func APITokenFromRequest(r *http.Request) string {
	if h := r.Header.Get("Authorization"); len(h) > 7 && strings.EqualFold(h[:7], "bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return r.Form.Get("apiKey")
}
