package gateways

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHTTPShutdown(t *testing.T) {
	ready := make(chan struct{})
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		checkRequest(t, r)
		close(ready)
		observed(t, r.Context().Done(), "cancellation")
	}))
	defer s.Close()
	h := map[string]string{"x-shipping": "enabled"}
	c := client(t, "", spec("http", 5000), Binding{URL: s.URL, Headers: h})
	done := make(chan error, 1)
	go func() {
		_, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(250))
		done <- err
	}()
	observed(t, ready, "arrival")
	c.Close()
	wait(t, done)
}
