package adapter

import (
	"context"
	"errors"
	"time"

	"srijika.local/service/model"
)

type Dispatcher interface {
	Dispatch(context.Context, model.Request) model.Reply
}

type Options struct {
	Concurrency int
	Deadline    time.Duration
}

type Adapter struct {
	dispatcher Dispatcher
	slots      chan struct{}
	deadline   time.Duration
}

func New(dispatcher Dispatcher, options Options) (*Adapter, error) {
	if dispatcher == nil || options.Concurrency < 1 || options.Concurrency > 1024 ||
		options.Deadline < time.Millisecond || options.Deadline > 2*time.Minute {
		return nil, errors.New("invalid HTTP adapter configuration")
	}
	return &Adapter{dispatcher, make(chan struct{}, options.Concurrency), options.Deadline}, nil
}
