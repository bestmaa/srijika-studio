package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func restart(ctx context.Context, path string, cfg queue.Config) error {
	queueA, err := queue.Open[notice](path, cfg)
	if err != nil {
		return err
	}
	if err = submit(ctx, queueA); err != nil {
		queueA.Close()
		return err
	}
	if err = queueA.Close(); err != nil {
		return err
	}
	queueB, err := queue.Open[notice](path, cfg)
	if err != nil {
		return err
	}
	defer queueB.Close()
	return deliver(ctx, queueB)
}
