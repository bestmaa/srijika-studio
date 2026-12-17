package sqlite

import (
	"encoding/json"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type schema map[string]map[string]struct {
	Type string `json:"type"`
}

func inspect(dir, id string) (storage.Migration, schema, error) {
	path := filepath.Join(dir, id)
	const limit = 2 << 20
	raw, first := read(path, "schema.json", limit)
	pg, second := read(path, "up.sql", limit)
	local, third := read(path, "sqlite.sql", limit)
	var fields schema
	if first != nil || second != nil || third != nil || json.Unmarshal(raw, &fields) != nil || fields == nil {
		return storage.Migration{}, nil, storage.ErrDrift
	}
	digest := checksum([]byte(checksum(raw, pg)), local)
	return storage.Migration{ID: id, Checksum: digest}, fields, nil
}
