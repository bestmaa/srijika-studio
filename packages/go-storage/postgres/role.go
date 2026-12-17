package postgres

import (
	"context"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
)

// Keep schema management on the separate migration connection.
const privileged = "SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR " +
	"EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE nspname IN ('srijika_meta','srijika_data') " +
	"AND has_schema_privilege(current_user, oid, 'CREATE')) FROM pg_catalog.pg_roles WHERE rolname=current_user"

func restricted(ctx context.Context, conn *pgx.Conn) error {
	return checkRole(ctx, conn.Config().ConnectTimeout, conn.QueryRow)
}

// Pool construction can outlive the caller that requested this connection.
func checkRole(ctx context.Context, wait time.Duration, query func(context.Context, string, ...any) pgx.Row) error {
	ctx, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	var elevated bool
	if err := query(ctx, privileged).Scan(&elevated); err != nil {
		return classify(err)
	}
	if elevated {
		return storage.ErrDenied
	}
	return nil
}
