package main

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type migrations []storage.Row

func (m migrations) Close() {}
func (m migrations) Transaction(_ context.Context, fn func(storage.Transaction) error) error {
	return fn(m)
}
func (m migrations) Query(string, ...any) ([]storage.Row, error) { return m, nil }
func (m migrations) Exec(string, ...any) (int64, error)          { return 0, storage.ErrDenied }
func TestUnpinnedReadiness(t *testing.T) {
	for _, tc := range []struct {
		rows   migrations
		status int
	}{{nil, 503}, {migrations{{"id": "000001"}}, 200}} {
		h := health{db: tc.rows}
		out := httptest.NewRecorder()
		h.readiness()(out, httptest.NewRequest("GET", "/readyz", nil))
		if out.Code != tc.status || out.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("unexpected readiness")
		}
	}
}
