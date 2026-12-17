package postgres

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgxpool"
)

func (p *Pool) acquire(ctx context.Context) (*pgxpool.Conn, error) {
	if p.closed.Load() {
		return nil, storage.ErrClosed
	}
	wait, cancel := context.WithTimeout(ctx, p.settings.Wait)
	defer cancel()
	conn, err := p.pool.Acquire(wait)
	switch {
	case err == nil:
		return conn, nil
	case ctx.Err() != nil:
		return nil, classify(ctx.Err())
	case p.closed.Load():
		return nil, storage.ErrClosed
	case wait.Err() != nil:
		return nil, storage.ErrBusy
	default:
		return nil, classify(err)
	}
}
