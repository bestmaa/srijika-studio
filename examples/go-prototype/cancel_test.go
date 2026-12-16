package main

import (
	"context"
	"testing"
)

func TestCancelledInsert(t *testing.T) {
	store := repository{rows: make(map[string]row)}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if store.insert(ctx, "a", row{}) || store.lookup("a") != nil {
		t.Fatal("Cancelled insert changed the repository")
	}
}
