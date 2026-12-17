package main

import (
	"context"
	"errors"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

var cleanupFailed = errors.New("object cleanup failed")

func (d *documents) compensate(ctx context.Context) error {
	cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
	defer stop()
	if d.store.Delete(cleanup, objectKey) != nil {
		return cleanupFailed
	}
	if ctx.Err() != nil {
		return files.ErrCancelled
	}
	return files.ErrUnavailable
}
