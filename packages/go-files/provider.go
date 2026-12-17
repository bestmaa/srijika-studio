// Package files defines a streaming object store. Operations authorize the caller
// before passing a private object key to a provider.
package files

import (
	"context"
	"io"
)

const (
	DefaultLimit = 524288
	ChunkSize    = 64 << 10
)

type Metadata struct {
	Size int64
}

// Provider borrows streams for one call. Put publishes only on success and
// never replaces an existing object. Delete is idempotent.
type Provider interface {
	Put(context.Context, string, io.Reader) (Metadata, error)
	Get(context.Context, string, io.Writer) (Metadata, error)
	Stat(context.Context, string) (Metadata, error)
	Delete(context.Context, string) error
}
