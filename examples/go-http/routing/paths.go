package routing

import (
	"net/http"
	"path"
	"strings"

	"example.org/orders-http/adapter"
)

func Pattern(declared string) string {
	return strings.ReplaceAll(declared, "/:id", "/{id}")
}

// Reject aliases before a router can redirect, clean or unescape them.
func Canonical(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.EscapedPath()
		if p != r.URL.Path || path.Clean(p) != p || !strings.HasPrefix(p, "/") {
			adapter.Reject(w, http.StatusNotFound)
			return
		}
		next.ServeHTTP(w, r)
	})
}
