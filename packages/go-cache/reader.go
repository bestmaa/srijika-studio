package cache

import (
	"crypto/rand"
	"sync/atomic"
	"time"
)

// Reader belongs to a single consistency domain. Share it with all writers.
// A stripe collision can evict another record but never reuses its values.
type Reader struct {
	provider    Provider
	ttl         time.Duration
	now         func() time.Time
	namespace   [16]byte
	generations [256]atomic.Uint64
}

// New disables caching for a nil provider or nonpositive TTL.
func New(provider Provider, ttl time.Duration) *Reader {
	r := &Reader{provider: provider, ttl: ttl, now: time.Now}
	rand.Read(r.namespace[:])
	return r
}

func (r *Reader) enabled() bool {
	return r != nil && r.provider != nil && r.ttl > 0
}
