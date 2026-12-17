package operations

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"testing"
)

type blockedDB struct{}

func (blockedDB) Transaction(context.Context, func(storage.Transaction) error) error {
	return storage.ErrBusy
}
func (blockedDB) Close() {}

const catalogRow = `{"method":"GET","operation":"read","resource":"orders",
"path":"/api/orders/:id","canonical":"/api/orders/:id","success":200,
"policy":"reader","fields":{"id":{"primary":true,"type":"uuid"}}}`

func catalog(t *testing.T) *Registry {
	t.Helper()
	r, err := Parse([]byte("[" + catalogRow + "]"))
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func login(context.Context, Request) (string, error) { return "user", nil }
