package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTrace(t *testing.T) {
	var logs bytes.Buffer
	writer := httptest.NewRecorder()
	handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if w.(*observed).Unwrap() != writer {
			t.Fatal("lost response controller")
		}
		panic("internal details")
	})
	req := httptest.NewRequest("GET", "/private", nil)
	req.Header.Set("X-Request-ID", "private")
	trace(handler, &logs).ServeHTTP(writer, req)
	id := writer.Header().Get("X-Request-ID")
	if id == "" || writer.Code != 500 || !strings.Contains(logs.String(), id) || strings.Contains(logs.String(), "private") || strings.Contains(logs.String(), "internal") {
		t.Fatal("trace disclosure")
	}
}
