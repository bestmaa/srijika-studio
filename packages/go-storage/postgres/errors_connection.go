package postgres

import (
	"errors"
	"io"
	"net"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func connectionError(err error) error {
	var connect *pgconn.ConnectError
	var network net.Error
	switch {
	case errors.Is(err, pgx.ErrTxClosed):
		return storage.ErrClosed
	case errors.As(err, &network) && network.Timeout():
		return storage.ErrTimeout
	case errors.As(err, &connect), errors.As(err, &network),
		errors.Is(err, pgconn.ErrConnClosed), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return storage.ErrUnavailable
	default:
		return storage.ErrDatabase
	}
}
