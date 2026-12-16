package main

import (
	"errors"
	"io"
	"mime"
	"net/http"
)

func body(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || kind != "application/json" {
		fail(w, 415, "Expected application/json.")
		return nil, false
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		fail(w, 413, "Request too large.")
		return nil, false
	}
	if err != nil {
		fail(w, 400, "Invalid input.")
		return nil, false
	}
	return data, true
}
