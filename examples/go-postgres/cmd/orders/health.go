package main

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"os"
)

type health struct {
	db       storage.Database
	expected []storage.Migration
}

func preflight(db storage.Database) (health, error) {
	h := health{db: db}
	if file, set := os.LookupEnv("SRIJIKA_HISTORY_FILE"); set {
		var err error
		h.expected, err = historyFile(file)
		if err != nil || !h.ready(context.Background()) {
			return health{}, historyError
		}
	}
	return h, nil
}
