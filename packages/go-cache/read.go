package cache

import "context"

// Read checks route, record and field permissions on hits and misses alike.
func (r *Reader) Read(ctx context.Context, rec Record, check Authorize, load Load) (Row, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	sample := r.sample(rec)
	scope, err := check(ctx, rec)
	if err != nil {
		return nil, err
	}
	p := sample.scope(rec, scope)
	if p.valid() {
		if row := r.hit(ctx, p.key, p.fields); row != nil && p.valid() {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			return row, nil
		}
	}
	return r.fetch(ctx, rec, scope, load, p)
}
