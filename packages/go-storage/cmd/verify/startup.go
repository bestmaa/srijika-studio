package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func require(ok bool) {
	if !ok {
		panic("Storage verification failed")
	}
}

func denyStartup() {
	db, err := postgres.FromEnv(context.Background(), postgres.Settings{})
	if db != nil {
		db.Close()
	}
	require(db == nil && err == storage.ErrDenied)
}
