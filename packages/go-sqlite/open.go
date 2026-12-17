// Package sqlite opens the local development database or a promoted PostgreSQL installation.
package sqlite

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

// Open never creates or migrates a database. The configured driver selects the connection.
func Open(ctx context.Context, root string, settings postgres.Settings) (storage.Database, error) {
	dir, err := directory(root)
	if err != nil {
		return nil, err
	}
	selected := driver(dir)
	if selected == "postgres" {
		pool, err := postgres.FromEnv(ctx, settings)
		if err != nil {
			return nil, err
		}
		return pool, nil
	}
	if selected != "sqlite" || !enabled || !valid(&settings) {
		return nil, storage.ErrConfiguration
	}
	return openLocal(ctx, dir, settings)
}
