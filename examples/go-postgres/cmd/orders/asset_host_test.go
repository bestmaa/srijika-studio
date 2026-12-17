package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func adminHost(t *testing.T, enabled bool) http.Handler {
	t.Helper()
	h := health{db: migrations{{"id": "000001"}}}
	handler, err := (&app{admin: enabled}).router(time.Second, h)
	if err != nil {
		t.Fatal(err)
	}
	return handler
}

func dispatchTo(handler http.Handler, method, path string) *httptest.ResponseRecorder {
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, httptest.NewRequest(method, path, nil))
	return out
}
