package main

import (
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

// The first worker stops between delivery and acknowledgement.
func TestDuplicateDelivery(t *testing.T) {
	now := int64(100)
	path := filepath.Join(t.TempDir(), "queue")
	ctx := t.Context()
	q := open(t, path, &now)
	submitNotice(t, q)
	box := inbox{sent: map[string]notice{}}
	first := send(t, q, &box)
	if err := q.Close(); err != nil {
		t.Fatal(err)
	}
	now = first.UntilMS
	q = open(t, path, &now)
	next := send(t, q, &box)
	if first.ID != next.ID || len(box.sent) != 1 || next.Attempt != 2 {
		t.Fatal("duplicate notification")
	}
	if q.Ack(ctx, first.Token) != queue.ErrStale || q.Ack(ctx, next.Token) != nil {
		t.Fatal("incorrect ack")
	}
}
