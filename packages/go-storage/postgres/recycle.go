package postgres

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// An action can change session settings or take advisory locks beyond COMMIT.
// Never hand a dirty connection to the next request.
func recycle(conn *pgxpool.Conn) {
	defer conn.Release()
	client := conn.Conn()
	if client.IsClosed() || client.PgConn().IsBusy() || client.PgConn().TxStatus() != 'I' {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if _, err := client.Exec(ctx, "DISCARD ALL"); err != nil {
		_ = client.Close(ctx)
	}
}
