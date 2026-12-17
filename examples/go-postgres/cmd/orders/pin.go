package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

var historyError = errors.New("Check SRIJIKA_HISTORY_FILE and migration history.")

const maxPin = 1 << 20

var checksum = regexp.MustCompile("^[a-f0-9]{64}$")

func parseHistory(raw []byte) ([]storage.Migration, error) {
	var rows [][]string
	if len(raw) > maxPin || json.Unmarshal(raw, &rows) != nil || len(rows) == 0 {
		return nil, historyError
	}
	result := make([]storage.Migration, len(rows))
	for i, row := range rows {
		if len(row) != 2 || row[0] != fmt.Sprintf("%06d", i+1) || !checksum.MatchString(row[1]) {
			return nil, historyError
		}
		result[i] = storage.Migration{ID: row[0], Checksum: row[1]}
	}
	return result, nil
}
