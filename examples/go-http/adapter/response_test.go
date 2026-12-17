package adapter

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"srijika.local/service/model"
)

func TestSafeFailure(t *testing.T) {
	for _, status := range []int{0, 200, 305, 500, 502, 599} {
		handler := endpoint(t, "GET", func(context.Context, model.Request) model.Reply {
			if status == 0 {
				panic("private")
			}
			if status == 200 {
				return model.Reply{Status: 200, Body: make(chan int)}
			}
			return model.Reply{Status: status, Body: "private"}
		})
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", "/api/orders/x", nil))
		if (w.Code != 500 && !(status == 502 && w.Code == 502)) || strings.Contains(w.Body.String(), "private") || w.Header().Get("Content-Type") != "application/json" {
			t.Fatal("unsafe dispatcher response")
		}
	}
}
