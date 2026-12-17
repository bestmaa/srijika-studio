package main

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"time"
)

func (h health) ready(parent context.Context) bool {
	ctx, cancel := context.WithTimeout(parent, 3*time.Second)
	defer cancel()
	if h.expected != nil {
		return storage.VerifyHistory(ctx, h.db, h.expected) == nil
	}
	return h.db.Transaction(ctx, probe) == nil
}

func probe(tx storage.Transaction) error {
	rows, err := tx.Query("SELECT id, checksum FROM srijika_meta.migrations LIMIT 1")
	if err != nil || len(rows) != 1 {
		return historyError
	}
	return nil
}
