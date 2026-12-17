package postgres

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

func cleanup(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}

func commit(ctx context.Context, tx pgx.Tx) error {
	if err := tx.Commit(ctx); err != nil {
		return outcome(ctx, err)
	}
	return nil
}

func outcome(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return classify(ctx.Err())
	}
	return classify(err)
}
