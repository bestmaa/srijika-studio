package postgres

import (
	"context"
	"sync"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
)

type scope struct {
	mu    sync.Mutex
	ctx   context.Context
	tx    pgx.Tx
	fault error
}

func (s *scope) run(action func(storage.Transaction) error) (err error) {
	defer func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.tx = nil
		if failure := outcome(s.ctx, s.fault); failure != nil {
			err = failure
		}
	}()
	if action == nil {
		return storage.ErrInvalid
	}
	return action(s)
}
