package cache

import "context"

// Invalidate is called after a confirmed commit. The local fence advances
// even if the provider is offline or cleanup is canceled.
func (r *Reader) Invalidate(ctx context.Context, rec Record) error {
	if !r.enabled() {
		return nil
	}
	tag := r.tag(rec)
	r.generations[tag[0]].Add(1)
	return r.provider.Invalidate(ctx, tag)
}
