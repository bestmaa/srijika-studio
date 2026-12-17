package main

import (
	"net/http"
	"strings"
	"testing"
)

func headers(t *testing.T, h http.Header, body string) {
	t.Helper()
	types := map[string]string{"index.html": "text/html; charset=utf-8", "admin.js": "text/javascript; charset=utf-8",
		"admin.css": "text/css; charset=utf-8", assetMetadata: "application/json"}
	if h.Get("Content-Type") != types[body] || h.Get("Cache-Control") != "private, no-store" || h.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal(h)
	}
	if h.Get("Referrer-Policy") != "no-referrer" {
		t.Fatal(h)
	}
	csp := h.Get("Content-Security-Policy")
	for _, part := range []string{"script-src 'self'", "style-src 'self'", "connect-src 'self'", "frame-ancestors 'none'"} {
		if !strings.Contains(csp, part) || strings.Contains(csp, "unsafe") {
			t.Fatal(csp)
		}
	}
}
