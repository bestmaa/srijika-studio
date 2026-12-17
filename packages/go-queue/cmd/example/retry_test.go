package main

import (
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func TestNotificationRetryLimit(t *testing.T) {
	now := int64(100)
	q := open(t, filepath.Join(t.TempDir(), "queue"), &now)
	ctx := t.Context()
	submitNotice(t, q)
	for i := 1; i <= 3; i++ {
		lease, err := q.Claim(ctx)
		if err != nil || lease.Attempt != i {
			t.Fatal(i, err)
		}
		if err = q.Retry(ctx, lease.Token, 1000); err != nil {
			t.Fatal(err)
		}
		if _, err = q.Claim(ctx); err != queue.ErrEmpty {
			t.Fatal("unexpected work")
		}
		now += 1000
	}
	if state, err := q.Status(ctx, "order:42:ready:sam"); err != nil || state != queue.Exhausted {
		t.Fatal(state, err)
	}
}
