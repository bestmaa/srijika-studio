package main

import (
	"encoding/json"

	"net/http"
)

func (h health) readiness() http.HandlerFunc {
	slots := make(chan struct{}, 2)
	return func(w http.ResponseWriter, r *http.Request) {
		ready := false
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
			ready = h.ready(r.Context())
		default:
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "private, no-store")
		if !ready {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
		_ = json.NewEncoder(w).Encode(map[string]bool{"ready": ready})
	}
}
