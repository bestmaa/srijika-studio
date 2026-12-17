package main

import (
	"context"
	"os"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func run() error {
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	cfg := queue.Config{Concurrency: 2, LeaseMS: 30000}
	local, err := queue.New[notice](cfg)
	if err != nil {
		return err
	}
	defer local.Close()
	if submit(ctx, local) != nil || deliver(ctx, local) != nil {
		return queue.ErrUnavailable
	}
	base, err := os.MkdirTemp("", "orders-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(base)
	return restart(ctx, base, cfg)
}
