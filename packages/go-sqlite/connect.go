package sqlite

import (
	"context"
	"database/sql"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func connect(ctx context.Context, path, root string, settings postgres.Settings) (*database, error) {
	expected, fields, err := planned(root)
	if err != nil {
		return nil, err
	}
	if !safeFiles(path) {
		return nil, storage.ErrConfiguration
	}
	db, err := sql.Open("sqlite3", dsn(path, settings.Wait))
	if err != nil {
		return nil, storage.ErrUnavailable
	}
	db.SetMaxOpenConns(1)
	local := &database{db: db, fields: fields, settings: settings, slot: make(chan struct{}, 1)}
	if err := storage.VerifyHistory(ctx, local, expected); err != nil {
		db.Close()
		return nil, historyFault(err)
	}
	return local, nil
}
