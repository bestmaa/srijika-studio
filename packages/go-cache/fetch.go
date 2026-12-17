package cache

import (
	"context"
	"maps"
)

func (r *Reader) fetch(ctx context.Context, rec Record, scope Scope, load Load, p probe) (Row, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	row, err := load(ctx, rec, scope)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out := project(row, p.fields)
	if shareable(out) && p.valid() {
		item := Entry{Key: p.key, Values: maps.Clone(out), Expires: r.now().Add(r.ttl)}
		_ = r.provider.Write(ctx, item)
	}
	return out, nil
}
