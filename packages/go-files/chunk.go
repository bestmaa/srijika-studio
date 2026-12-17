package files

import (
	"context"
	"io"
)

func chunk(ctx context.Context, dst io.Writer, src io.Reader, buf []byte, left int64) (int, error) {
	if ctx.Err() != nil {
		return 0, ErrCancelled
	}
	if left < int64(len(buf)) {
		buf = buf[:left+1]
	}
	n, err := src.Read(buf)
	if n < 0 || n > len(buf) || ctx.Err() != nil || err != nil && err != io.EOF {
		return 0, transferError(ctx, err)
	}
	if int64(n) > left {
		return 0, ErrSize
	}
	if n > 0 {
		written, fail := dst.Write(buf[:n])
		if written != n || fail != nil || ctx.Err() != nil {
			return 0, transferError(ctx, fail)
		}
	}
	return n, err
}
