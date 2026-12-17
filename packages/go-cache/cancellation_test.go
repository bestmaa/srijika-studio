package cache

import (
	"context"
	"testing"
	"time"
)

func TestCanceledInvalidationStillFencesAndCanceledReadIsRejected(t *testing.T) {
	for _, p := range bindings() {
		r := New(p, time.Minute)
		s := source{}
		s.expect(t, r, "first")
		ctx, stop := context.WithCancel(t.Context())
		stop()
		row, err := r.Read(ctx, order, permit(scoped()), s.load)
		if err != context.Canceled || row != nil {
			t.Fatal(row, err)
		}
		if err := r.Invalidate(ctx, order); err != context.Canceled {
			t.Fatal(err)
		}
		s.expect(t, r, "changed")
	}
}
