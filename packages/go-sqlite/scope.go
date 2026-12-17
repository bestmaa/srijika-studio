package sqlite

import (
	"context"
	"database/sql"
	"sync"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type scope struct {
	mu     sync.Mutex
	ctx    context.Context
	tx     *sql.Tx
	fields schema
	fault  error
}

func (s *scope) run(action func(storage.Transaction) error) (err error) {
	defer func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.tx = nil
		if fault := outcome(s.ctx, s.fault); fault != nil {
			err = fault
		}
	}()
	return action(s)
}
