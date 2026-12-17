package adapter

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"srijika.local/service/model"
)

func TestRouteIsolation(t *testing.T) {
	handler := endpoint(t, "GET", func(context.Context, model.Request) model.Reply {
		t.Fatal("request reached wrong operation")
		return model.Reply{}
	})
	for path, status := range map[string]int{
		"/api/orders": 404, "/api/orders/": 404, "/api/orders/..": 404,
		"/api/%6frders/x": 404, "/api/orders/%78": 404, "/api/orders/a%2Fb": 404,
		"/api/others/x": 404, "/api/orders/x/cancel": 404, "/api/orders/x": 400,
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, strings.NewReader("{}")))
		if w.Code != status {
			t.Errorf("%s returned %d", path, w.Code)
		}
	}
}
