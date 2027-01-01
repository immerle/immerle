package httputil

import (
	"context"
	"net/http"
	"net/netip"
	"testing"
)

func TestValidateFetchURL(t *testing.T) {
	tests := []struct {
		name    string
		rawURL  string
		wantErr bool
	}{
		{"malformed", "http://[::1", true},
		{"bad scheme", "ftp://8.8.8.8/file", true},
		{"empty host", "http:///path", true},
		{"loopback", "http://127.0.0.1/", true},
		{"private", "http://10.0.0.5/", true},
		{"unresolvable", "http://this-host-does-not-exist.invalid/", true},
		{"public IP literal", "http://8.8.8.8/", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateFetchURL(context.Background(), tt.rawURL)
			if (err != nil) != tt.wantErr {
				t.Errorf("ValidateFetchURL(%q) error = %v, wantErr %v", tt.rawURL, err, tt.wantErr)
			}
		})
	}
}

func TestRealIP(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8")}
	tests := []struct {
		name, remoteAddr string
		xff              []string
		want             string
	}{
		{"no proxy", "203.0.113.9:1234", nil, "203.0.113.9"},
		{"untrusted peer cannot choose its IP", "203.0.113.9:1234", []string{"1.1.1.1"}, "203.0.113.9"},
		{"trusted proxy", "10.0.0.1:1234", []string{"203.0.113.9"}, "203.0.113.9"},
		{"spoofed hop is ignored", "10.0.0.1:1234", []string{"1.1.1.1, 203.0.113.9"}, "203.0.113.9"},
		{"spoofed separate header is ignored", "10.0.0.1:1234", []string{"1.1.1.1", "203.0.113.9"}, "203.0.113.9"},
		{"chain of trusted proxies", "10.0.0.1:1234", []string{"203.0.113.9, 10.0.0.2"}, "203.0.113.9"},
		{"garbage", "10.0.0.1:1234", []string{"nope"}, "10.0.0.1"},
		{"mapped peer, IPv6 client", "[::ffff:10.0.0.1]:1234", []string{"2001:db8::1"}, "2001:db8::1"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &http.Request{Header: http.Header{"X-Forwarded-For": tt.xff}, RemoteAddr: tt.remoteAddr}
			var got string
			RealIP(trusted)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = ClientIP(r) })).ServeHTTP(nil, r)
			if got != tt.want {
				t.Errorf("client IP = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestAPITokenFromRequest(t *testing.T) {
	t.Run("bearer header", func(t *testing.T) {
		r := &http.Request{Header: http.Header{"Authorization": []string{"Bearer secret-token"}}}
		if got := APITokenFromRequest(r); got != "secret-token" {
			t.Errorf("got %q, want %q", got, "secret-token")
		}
	})

	t.Run("bearer header case-insensitive", func(t *testing.T) {
		r := &http.Request{Header: http.Header{"Authorization": []string{"bearer secret-token"}}}
		if got := APITokenFromRequest(r); got != "secret-token" {
			t.Errorf("got %q, want %q", got, "secret-token")
		}
	})

	t.Run("apiKey form param fallback", func(t *testing.T) {
		r, err := http.NewRequest(http.MethodGet, "http://example.com/?apiKey=form-token", nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := r.ParseForm(); err != nil {
			t.Fatal(err)
		}
		if got := APITokenFromRequest(r); got != "form-token" {
			t.Errorf("got %q, want %q", got, "form-token")
		}
	})
}
