package cache

import (
	"context"
	"encoding/binary"
	"slices"
)

func (s stamp) key(scope Scope) Key {
	fields := slices.Clone(scope.Fields)
	slices.Sort(fields)
	number := binary.BigEndian.AppendUint64(nil, s.generation)
	parts := []string{string(number), scope.Actor, scope.Policy}
	return Key{Record: s.tag, Variant: digest(append(parts, fields...)...)}
}

func (r *Reader) hit(ctx context.Context, key Key, fields []string) Row {
	entry, ok, err := r.provider.Read(ctx, key)
	if err != nil || !ok || entry.Key != key || !entry.Expires.After(r.now()) {
		return nil
	}
	values := project(entry.Values, fields)
	if !shareable(values) {
		return nil
	}
	return values
}
