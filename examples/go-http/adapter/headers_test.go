package adapter

import (
	"context"
	"net/http/httptest"
	"testing"

	"srijika.local/service/model"
)

func TestEnvelope(t *testing.T) {
	path := "/api/orders/123?x=a+b%2B&x=%20"
	handler := endpoint(t, "DELETE", func(ctx context.Context, req model.Request) model.Reply {
		if _, ok := ctx.Deadline(); !ok || req.Method != "DELETE" || req.Path != path ||
			req.Headers["cookie"] != "a=1; b=2" || req.Headers["x-test"] != "a, b" || req.Headers["host"] != "example.com" {
			t.Fatal("request changed")
		}
		return model.Reply{Status: 204, Body: "unused"}
	})
	r := httptest.NewRequest("DELETE", path, nil)
	r.Header["Cookie"] = []string{"a=1", "b=2"}
	r.Header["X-Test"] = []string{"a", "b"}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 204 || w.Body.Len() != 0 || w.Header().Get("Content-Type") != "" || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("incorrect no-content response")
	}
}
