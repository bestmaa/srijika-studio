package queue

import (
	"bytes"
	"encoding/json"
)

func load[T any](disk *snapshot) ([]entry, error) {
	if err := disk.discard(); err != nil {
		return nil, err
	}
	data, err := disk.read()
	if err != nil || data == nil {
		return nil, err
	}
	var doc document
	if json.Unmarshal(data, &doc) != nil || len(doc.Rows) > maxEntries {
		return nil, ErrUnavailable
	}
	original, err := encode(doc.Rows)
	if err != nil || !bytes.Equal(original, data) || !validRows[T](doc.Rows) {
		return nil, ErrUnavailable
	}
	return doc.Rows, nil
}
