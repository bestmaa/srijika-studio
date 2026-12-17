package postgres

import (
	"context"
	"testing"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
)

type blockedRow struct{ ctx context.Context }

func (r blockedRow) Scan(...any) error { <-r.ctx.Done(); return r.ctx.Err() }

func TestStartupProbeHasItsOwnDeadline(t *testing.T) {
	query := func(ctx context.Context, _ string, _ ...any) pgx.Row {
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("unbounded startup check")
		}
		return blockedRow{ctx}
	}
	if err := checkRole(context.Background(), time.Millisecond, query); err != storage.ErrTimeout {
		t.Fatal("expected bounded role check")
	}
}
