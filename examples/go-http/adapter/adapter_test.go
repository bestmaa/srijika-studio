package adapter

import (
	"context"
	"net/http"
	"testing"
	"time"

	"srijika.local/service"
	"srijika.local/service/model"
)

type dispatchFunc func(context.Context, model.Request) model.Reply

func (fn dispatchFunc) Dispatch(ctx context.Context, req model.Request) model.Reply {
	return fn(ctx, req)
}

func endpoint(t *testing.T, method string, fn dispatchFunc) http.Handler {
	t.Helper()
	a, err := New(fn, Options{Concurrency: 1, Deadline: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	return a.Handler(service.Operation{Method: method, Path: "/api/orders/:id"})
}
