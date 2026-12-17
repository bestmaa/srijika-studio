package gateways

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInvalidReply(t *testing.T) {
	for _, body := range incompatible() {
		serve := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id := checkRequest(t, r)
			fmt.Fprint(w, strings.ReplaceAll(body, "{id}", id))
		}))
		h := map[string]string{"x-shipping": "enabled"}
		c := client(t, "", spec("http", 1000), Binding{URL: serve.URL, Headers: h})
		_, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(250))
		serve.Close()
		if Status(err) != 502 {
			t.Fatalf("reply: %.80s, err %v", body, err)
		}
	}
}
