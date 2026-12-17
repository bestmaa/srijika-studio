package main

import (
	"context"
	"errors"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

var forbidden = errors.New("order unavailable")
var rolledBack = errors.New("change rolled back")

type account struct {
	id         string
	route      bool
	department string
	totals     bool
}

type orders struct {
	reader  *cache.Reader
	record  cache.Record
	status  string
	loads   int
	cleanup error
}

func (s *orders) read(ctx context.Context, user account) (cache.Row, error) {
	return s.reader.Read(ctx, s.record, authorize(user), s.load)
}
