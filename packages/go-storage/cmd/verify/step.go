package main

import (
	"bufio"
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func step(db storage.Database, input *bufio.Scanner) {
	ctx := context.Background()
	switch command := input.Text(); command {
	case "create":
		require(db.Transaction(ctx, create) == nil)
	case "lock":
		require(db.Transaction(ctx, increment) == nil)
	case "pool":
		reuse(db)
	case "stale":
		stale(db)
	case "abort":
		abort(db, input)
	case "timeout":
		require(db.Transaction(ctx, pause) == storage.ErrTimeout)
	default:
		rollback(db, command)
	}
}
