package cache

import "sync/atomic"

type stamp struct {
	tag        [32]byte
	current    *atomic.Uint64
	generation uint64
}

func (r *Reader) sample(rec Record) stamp {
	if !r.enabled() {
		return stamp{}
	}
	tag := r.tag(rec)
	current := &r.generations[tag[0]]
	return stamp{tag, current, current.Load()}
}

func (s stamp) valid() bool {
	return s.current != nil && s.generation == s.current.Load()
}
