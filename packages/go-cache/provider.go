package cache

import (
	"context"
	"time"
)

// Key contains opaque digests. Invalidate removes every variant of Record.
type Key struct {
	Record  [32]byte
	Variant [32]byte
}

type Entry struct {
	Key     Key
	Values  Row
	Expires time.Time
}

// Provider is a trusted store. Reader enforces expiry and authorization.
// Implementations must support concurrent use and respect context deadlines.
type Provider interface {
	Read(context.Context, Key) (Entry, bool, error)
	Write(context.Context, Entry) error
	Invalidate(context.Context, [32]byte) error
}
