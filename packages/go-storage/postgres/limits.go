package postgres

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

func limits(ctx context.Context, tx pgx.Tx, d time.Duration) error {
	const sql = "SELECT set_config('statement_timeout',$1,true), set_config('idle_in_transaction_session_timeout',$1,true)"
	_, err := tx.Exec(ctx, sql, strconv.FormatInt(d.Milliseconds(), 10))
	return outcome(ctx, err)
}
