package adapter

import (
	"net/http/httptest"
	"testing"

	"srijika.local/service/model"
)

func TestOperationFailure(t *testing.T) {
	for _, item := range []struct {
		body map[string]string
		want string
	}{
		{map[string]string{"error": "Operation failed."}, `{"error":"Operation failed."}`},
		{map[string]string{"error": "private"}, `{"error":"Internal error."}`},
		{map[string]string{"error": "Operation failed.", "detail": "private"}, `{"error":"Internal error."}`},
	} {
		w := httptest.NewRecorder()
		respond(w, model.Reply{Status: 500, Body: item.body})
		if w.Code != 500 || w.Body.String() != item.want {
			t.Fatal("unexpected operation failure")
		}
	}
}
