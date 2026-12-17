package adapter

import (
	"net/http"
	"strings"

	"srijika.local/service"
)

// Bind the declared template to the original path, independent of router captures.
func matches(op service.Operation, r *http.Request) bool {
	if r.URL.Opaque != "" || r.URL.RawPath != "" || r.URL.EscapedPath() != r.URL.Path {
		return false
	}
	pattern, parts := strings.Split(op.Path, "/"), strings.Split(r.URL.Path, "/")
	if len(pattern) != len(parts) {
		return false
	}
	for i, key := range pattern {
		part := parts[i]
		if key == ":id" {
			if part == "" || part == "." || part == ".." {
				return false
			}
		} else if part != key {
			return false
		}
	}
	return true
}
