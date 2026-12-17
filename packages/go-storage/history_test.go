package storage_test

import (
	"context"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type records []storage.Row

func (r records) Transaction(ctx context.Context, fn func(storage.Transaction) error) error {
	return fn(r)
}
func (r records) Close()                                      {}
func (r records) Exec(string, ...any) (int64, error)          { return 0, storage.ErrDenied }
func (r records) Query(string, ...any) ([]storage.Row, error) { return r, nil }

func TestHistoryWithAlternateDriver(t *testing.T) {
	db := records{{"id": "1", "checksum": "a"}, {"id": "2", "checksum": "b"}}
	a := storage.Migration{ID: "1", Checksum: "a"}
	b := storage.Migration{ID: "2", Checksum: "b"}
	if err := storage.VerifyHistory(t.Context(), db, []storage.Migration{a, b}); err != nil {
		t.Fatal(err)
	}
	if err := storage.VerifyHistory(t.Context(), db, []storage.Migration{b, a}); err != storage.ErrDrift {
		t.Fatal("unexpected order accepted")
	}
}
