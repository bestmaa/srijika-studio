package adapter

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"srijika.local/service"
	"srijika.local/service/model"
)

func TestSlashAdapter(t *testing.T) {
	fn := dispatchFunc(func(_ context.Context, req model.Request) model.Reply {
		if req.Method != "GET" || req.Path != "/api/old/abc/?q=yes" {
			t.Fatal(req)
		}
		return model.Reply{Status: 204}
	})
	host := Adapter{dispatcher: fn, slots: make(chan struct{}, 1), deadline: time.Second}
	ops := []service.Operation{{Method: "GET", Path: "/api/old/:id/"}}
	next := host.WithTrailingSlashes(http.NotFoundHandler(), ops)
	for path, want := range map[string]int{"/api/old/abc/?q=yes": 204, "/api/old/abc": 404, "/api/old/a%2Fb/": 404, "/api/old/../": 404, "/api/old//": 404, "/api/old/abc/x/": 404} {
		w := httptest.NewRecorder()
		next.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want || w.Header().Get("Location") != "" {
			t.Errorf("%s returned %d", path, w.Code)
		}
	}
}
