package main

import "net/http"

func allowed(w http.ResponseWriter, r *http.Request) bool {
	if len(r.Header.Values("Authorization")) != 1 || r.Header.Get("Authorization") != "Bearer demo" {
		fail(w, 403, "Operation forbidden.")
		return false
	}
	if r.URL.RawQuery != "" {
		fail(w, 400, "Invalid query parameters.")
		return false
	}
	if r.Context().Err() != nil {
		return false
	}
	return true
}
