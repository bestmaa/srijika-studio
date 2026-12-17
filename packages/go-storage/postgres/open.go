package postgres

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgxpool"
)

func Open(ctx context.Context, raw string, settings Settings) (*Pool, error) {
	if !settings.defaults() {
		return nil, storage.ErrConfiguration
	}
	config, err := configure(raw, settings)
	if err != nil {
		return nil, err
	}
	client, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, classify(err)
	}
	pool := &Pool{pool: client, settings: settings}
	conn, err := pool.acquire(ctx)
	if err != nil {
		pool.Close()
		return nil, err
	}
	conn.Release()
	return pool, nil
}
