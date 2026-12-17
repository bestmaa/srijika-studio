package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBodyLimits(t *testing.T) {
	for _, tc := range []struct {
		kind, body string
		status     int
	}{
		{"application/json; charset=utf-8", strings.Repeat("x", 1<<20), 200},
		{"application/json", strings.Repeat("x", 1<<20+1), 413},
		{"text/plain", "{}", 415},
	} {
		request := httptest.NewRequest("POST", "/", strings.NewReader(tc.body))
		request.Header.Set("Content-Type", tc.kind)
		w := httptest.NewRecorder()
		_, ok := body(w, request)
		if ok != (tc.status == 200) || w.Code != tc.status {
			t.Errorf("status %d, accepted=%v", w.Code, ok)
		}
	}
}
