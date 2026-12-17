package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (s statement) decode(names []string, values []any, fields schema) (storage.Row, error) {
	row := make(storage.Row, len(names))
	for i, name := range names {
		if _, dup := row[name]; dup {
			return nil, storage.ErrDatabase
		}
		// A joined projection may alias a name from a different table.
		kind := ""
		if !s.joined {
			kind = fields[s.table][name].Type
		}
		if s.flags[name] {
			kind = "boolean"
		}
		value, err := scalar(kind, values[i])
		if err != nil {
			return nil, storage.ErrDatabase
		}
		row[name] = value
	}
	return row, nil
}
