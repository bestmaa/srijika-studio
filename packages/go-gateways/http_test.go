package gateways

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHTTP(t *testing.T) {
	serve := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := checkRequest(t, r)
		fmt.Fprintf(w, `{"version":1,"id":"%s","output":{"cents":9007199254740991}}`, id)
	}))
	defer serve.Close()
	h := map[string]string{"x-shipping": "enabled"}
	c := client(t, "", spec("http", 1000), Binding{URL: serve.URL, Headers: h})
	h["x-shipping"] = "changed"
	call := c.ForOperation("orders.quote").Call
	data, err := call(t.Context(), "shipping", weight(250))
	if err != nil || data["cents"] != int64(safe) {
		t.Fatal(data, err)
	}
}
