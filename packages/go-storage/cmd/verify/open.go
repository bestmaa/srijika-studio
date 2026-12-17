package main

import (
	"context"
	"os"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func open() storage.Database {
	ctx := context.Background()
	settings := postgres.Settings{MaxSize: 1, Wait: 500 * time.Millisecond, Timeout: 4 * time.Second}
	db, err := postgres.FromEnv(ctx, settings)
	require(err == nil && len(os.Args) == 2)
	history := []storage.Migration{{ID: "000001", Checksum: os.Args[1]}}
	require(storage.VerifyHistory(ctx, db, history) == nil)
	require(storage.VerifyHistory(ctx, db, nil) == storage.ErrDrift)
	history[0].Checksum += "x"
	require(storage.VerifyHistory(ctx, db, history) == storage.ErrDrift)
	return db
}
