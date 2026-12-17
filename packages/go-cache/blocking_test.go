package cache

import (
	"context"
	"sync"
)

type blocking struct {
	Provider
	once    sync.Once
	entered chan struct{}
	resume  chan struct{}
}

func (b *blocking) Write(ctx context.Context, e Entry) error {
	b.once.Do(func() {
		close(b.entered)
		<-b.resume
	})
	return b.Provider.Write(ctx, e)
}
