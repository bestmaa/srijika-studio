package main

import (
	"net/http"
	"regexp"
	"strings"
)

var page = regexp.MustCompile(`^(/[a-zA-Z0-9_-]+)*$`)

// Serve only the in-memory build. Unmatched requests retain the API's path checks.
func panel(mount string, files map[string][]byte, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		suffix, matched := strings.CutPrefix(r.URL.Path, mount)
		read := r.Method == "GET" || r.Method == "HEAD"
		if read && matched && r.URL.EscapedPath() == r.URL.Path {
			if suffix == "/" || page.MatchString(suffix) {
				sendAsset(w, r, "index.html", files["index.html"])
				return
			}
			name, slash := strings.CutPrefix(suffix, "/")
			if slash && name != "index.html" && files[name] != nil {
				sendAsset(w, r, name, files[name])
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
