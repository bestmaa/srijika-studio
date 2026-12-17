package adapter

import (
	"context"
	"io"
	"net/http/httptest"
	"testing"
	"time"

	"srijika.local/service/model"
)

func TestBlockedRead(t *testing.T) {
	handler := endpoint(t, "POST", func(context.Context, model.Request) model.Reply {
		t.Fatal("incomplete upload reached dispatcher")
		return model.Reply{}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Millisecond)
	defer cancel()
	reader, writer := io.Pipe()
	defer writer.Close()
	guard := time.AfterFunc(2*time.Second, func() { _ = writer.Close() })
	defer guard.Stop()
	req := httptest.NewRequest("POST", "/api/orders/x", reader).WithContext(ctx)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != 504 || !guard.Stop() {
		t.Fatal("upload deadline was ignored")
	}
}
