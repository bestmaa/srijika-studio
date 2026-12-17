package main

import (
	"context"
	"strconv"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func fixedTime() int64 { return 1_700_000_000_000 }

func deliver(q queue.Queue[[2]int64], i int) int64 {
	ctx := context.Background()
	job := queue.Job[[2]int64]{
		ID: "order:" + strconv.Itoa(i), Payload: [2]int64{125, 2},
		MaxAttempts: 3, DeadlineMS: fixedTime() + 60000,
	}
	if q.Enqueue(ctx, job) != nil {
		return -1
	}
	event, err := q.Claim(ctx)
	if err != nil {
		return -1
	}
	amount := event.Payload[0] * event.Payload[1]
	if q.Ack(ctx, event.Token) != nil {
		return -1
	}
	return amount
}
