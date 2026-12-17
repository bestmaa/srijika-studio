package adapter

import (
	"context"
	"errors"
	"io"
	"net/http"
	"time"
)

const maxBody = 1 << 20

// The request context alone cannot interrupt a blocked socket read.
func limited(ctx context.Context, w http.ResponseWriter, r *http.Request) ([]byte, error) {
	until, _ := ctx.Deadline()
	controller := http.NewResponseController(w)
	err := controller.SetReadDeadline(until)
	if errors.Is(err, http.ErrNotSupported) {
		body := r.Body
		stop := context.AfterFunc(ctx, func() { _ = body.Close() })
		defer stop()
	} else if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err == nil {
		_ = controller.SetReadDeadline(time.Time{})
	}
	return data, err
}
