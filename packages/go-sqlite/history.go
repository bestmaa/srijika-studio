package sqlite

import (
	"fmt"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func planned(root string) ([]storage.Migration, schema, error) {
	dir, files, err := migrationFiles(root)
	if err != nil {
		return nil, nil, storage.ErrDrift
	}
	var expected []storage.Migration
	var fields schema
	for _, e := range files {
		id := fmt.Sprintf("%06d", len(expected)+1)
		if e.Name() != id || !e.IsDir() {
			return nil, nil, storage.ErrDrift
		}
		var migration storage.Migration
		migration, fields, err = inspect(dir, id)
		if err != nil {
			return nil, nil, err
		}
		expected = append(expected, migration)
	}
	return expected, fields, reviewed(expected)
}
