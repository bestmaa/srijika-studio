package queue

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
)

type document struct {
	Version int
	Rows    []entry
	Digest  string
}

func encode(rows []entry) ([]byte, error) {
	body, err := json.Marshal(rows)
	if err != nil {
		return nil, ErrUnavailable
	}
	sum := sha256.Sum256(body)
	data, err := json.Marshal(document{1, rows, hex.EncodeToString(sum[:])})
	if err != nil || len(data) > maxSnapshot {
		return nil, ErrUnavailable
	}
	return data, nil
}
