package gateways

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestNoRetryOrRedirect(t *testing.T) {
	for _, status := range []int{307, 308, 429, 503} {
		var hits atomic.Int32
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			w.Header().Set("Location", "/next")
			w.WriteHeader(status)
		}))
		c := client(t, "", spec("http", 1000), Binding{URL: s.URL})
		_, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(250))
		s.Close()
		if hits.Load() != 1 || Status(err) != 502 {
			t.Fatal(status, hits.Load(), err)
		}
	}
}
