package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func signOutAt(t *testing.T, s *httptest.Server, origin string, status int) {
	t.Helper()
	req, err := http.NewRequest("POST", s.URL+"/api/_modules/auth/sign-out", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin)
	req.Header.Set("Cookie", "sj_session="+strings.Repeat("a", 64))
	res, err := s.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != status {
		t.Fatal(res.StatusCode)
	}
	if status == 200 && !strings.Contains(res.Header.Get("Set-Cookie"), "sj_session=;") {
		t.Error("session was not cleared")
	}
}
