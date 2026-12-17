package sqlite

import (
	"database/sql"
	"sync"

	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

type database struct {
	db       *sql.DB
	settings postgres.Settings
	fields   schema
	gate     sync.RWMutex
	slot     chan struct{}
	release  func()
	closed   bool
}

func (d *database) Close() {
	d.gate.Lock()
	defer d.gate.Unlock()
	if !d.closed {
		d.closed = true
		d.db.Close()
		d.release()
	}
}
