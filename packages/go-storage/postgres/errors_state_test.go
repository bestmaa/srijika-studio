package postgres

import (
	"fmt"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestSQLStates(t *testing.T) {
	for want, codes := range map[storage.Fault][]string{
		storage.ErrInvalid: {"23502", "22P02", "22003", "22007", "22008"},
		storage.ErrUnique:  {"23505"}, storage.ErrCheck: {"23514"}, storage.ErrForeignKey: {"23503"},
		storage.ErrTimeout: {"57014", "55P03"}, storage.ErrBusy: {"53300", "57P03", "40001", "40P01"},
		storage.ErrDatabase: {"42501", "99999"},
	} {
		for _, code := range codes {
			db := &pgconn.PgError{Code: code, Message: "hidden", Detail: "hidden"}
			if got := classify(fmt.Errorf("hidden: %w", db)); got != want {
				t.Errorf("SQLSTATE %s expected only %v", code, want)
			}
		}
	}
}
