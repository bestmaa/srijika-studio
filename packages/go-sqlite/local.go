package sqlite

import (
	"context"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func openLocal(ctx context.Context, root string, settings postgres.Settings) (storage.Database, error) {
	dir, err := directory(filepath.Join(root, ".srijika", "local-db"))
	if err != nil {
		return nil, err
	}
	release, err := acquire(dir)
	if err != nil {
		return nil, err
	}
	if driver(root) != "sqlite" {
		release()
		return nil, storage.ErrConfiguration
	}
	db, err := connect(ctx, filepath.Join(dir, "data.sqlite"), root, settings)
	if err != nil {
		release()
		return nil, err
	}
	db.release = release
	return db, nil
}
