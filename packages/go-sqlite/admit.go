package sqlite

import (
	"context"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (d *database) admit(ctx context.Context) error {
	timer := time.NewTimer(d.settings.Wait)
	defer timer.Stop()
	select {
	case d.slot <- struct{}{}:
		d.gate.RLock()
		if !d.closed {
			return nil
		}
		d.finish()
		return storage.ErrClosed
	case <-ctx.Done():
		return outcome(ctx, nil)
	case <-timer.C:
		return storage.ErrBusy
	}
}

func (d *database) finish() {
	d.gate.RUnlock()
	<-d.slot
}
