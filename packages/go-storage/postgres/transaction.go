package postgres

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (p *Pool) Transaction(parent context.Context, action func(storage.Transaction) error) error {
	conn, err := p.acquire(parent)
	if err != nil {
		return err
	}
	defer recycle(conn)
	ctx, cancel := context.WithTimeout(parent, p.settings.Timeout)
	defer cancel()
	tx, err := conn.Begin(ctx)
	if err != nil {
		return outcome(ctx, err)
	}
	defer cleanup(tx)
	if err := limits(ctx, tx, p.settings.Timeout); err != nil {
		return err
	}
	s := &scope{ctx: ctx, tx: tx}
	if err := s.run(action); err != nil {
		return err
	}
	return commit(ctx, tx)
}
