// Package postgres implements the storage contract with a bounded pgx pool.
package postgres

import (
	"context"
	"os"
	"sync/atomic"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Pool struct {
	pool     *pgxpool.Pool
	settings Settings
	closed   atomic.Bool
}

var _ storage.Database = (*Pool)(nil)

func FromEnv(ctx context.Context, settings Settings) (*Pool, error) {
	return Open(ctx, os.Getenv("DATABASE_URL"), settings)
}

func (p *Pool) Close() {
	p.closed.Store(true)
	p.pool.Close()
}
