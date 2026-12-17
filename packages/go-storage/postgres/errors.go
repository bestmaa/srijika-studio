package postgres

import (
	"context"
	"errors"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
)

func classify(err error) error {
	var fault storage.Fault
	var server *pgconn.PgError
	switch {
	case err == nil:
		return nil
	case errors.As(err, &fault):
		return fault
	case errors.Is(err, context.Canceled):
		return storage.ErrCancelled
	case errors.Is(err, context.DeadlineExceeded) || pgconn.Timeout(err):
		return storage.ErrTimeout
	case errors.As(err, &server):
		return stateError(server.Code)
	default:
		return connectionError(err)
	}
}
