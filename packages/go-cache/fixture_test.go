package cache

import (
	"context"
	"errors"
	"testing"
)

var order = Record{"shop", "orders", "27"}
var unavailable = errors.New("unavailable")

func scoped() Scope {
	return Scope{Actor: "lee", Policy: "orders.read/v1", Fields: []string{"note"}, Cacheable: true}
}

func permit(s Scope) Authorize {
	return func(context.Context, Record) (Scope, error) { return s, nil }
}

func get(t *testing.T, r *Reader, rec Record, s Scope, load Load) Row {
	t.Helper()
	row, err := r.Read(t.Context(), rec, permit(s), load)
	if err != nil {
		t.Fatal(err)
	}
	return row
}
