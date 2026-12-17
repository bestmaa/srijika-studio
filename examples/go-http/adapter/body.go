package adapter

import (
	"context"
	"errors"
	"net/http"
	"os"
)

func read(ctx context.Context, w http.ResponseWriter, r *http.Request, media string) ([]byte, int) {
	if ctx.Err() != nil {
		return nil, 504
	}
	if r.Body == nil || r.Body == http.NoBody {
		return nil, validate(r.Method, media, nil)
	}
	data, err := limited(ctx, w, r)
	var large *http.MaxBytesError
	switch {
	case errors.As(err, &large):
		return nil, 413
	case ctx.Err() != nil || os.IsTimeout(err):
		return nil, 504
	case err != nil:
		return nil, 400
	default:
		return data, validate(r.Method, media, data)
	}
}
