package main

import (
	"net/http/httptest"
	"testing"
)

func TestPrototypeScope(t *testing.T) {
	service := api{
		read:   operation{"GET", "/api/orders/:id", "staff", "", 200},
		create: operation{"POST", "/api/orders", "staff", "", 201},
	}
	for _, tc := range []struct {
		method, path string
		status       int
	}{
		{"GET", "/api/orders", 404},
		{"GET", "/api/orders/bad", 400},
		{"POST", "/api/orders/id/cancel", 404},
		{"DELETE", "/api/orders/id", 404},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.Header.Set("Authorization", "Bearer demo")
		w := httptest.NewRecorder()
		service.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s returned %d", tc.method, tc.path, w.Code)
		}
	}
}
