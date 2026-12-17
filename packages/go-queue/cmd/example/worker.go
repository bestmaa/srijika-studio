package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func deliver(ctx context.Context, q queue.Queue[notice]) error {
	worker, stop := context.WithCancel(ctx)
	defer stop()
	box := inbox{sent: make(map[string]notice)}
	send := func(ctx context.Context, id string, payload notice) error {
		if err := box.send(ctx, id, payload); err != nil {
			return err
		}
		stop()
		return nil
	}
	if err := queue.Run(worker, q, 2, 1000, send); err != nil {
		return err
	}
	if len(box.sent) != 1 || box.sent["order:42:ready:sam"].Order != "42" {
		return queue.ErrUnavailable
	}
	if _, err := q.Claim(ctx); err != queue.ErrEmpty {
		return queue.ErrUnavailable
	}
	return nil
}
