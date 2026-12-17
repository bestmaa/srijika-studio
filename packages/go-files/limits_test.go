package files

import (
	"strings"
	"testing"
)

func TestWriteLimits(t *testing.T) {
	for _, limit := range []int{7, DefaultLimit} {
		option := int64(limit)
		if limit == DefaultLimit {
			option = 0
		}
		local, path := store(t, option)
		for _, n := range []int{0, limit + 1} {
			in := strings.NewReader(strings.Repeat("x", n))
			if _, err := local.Put(t.Context(), key, in); err != ErrSize {
				t.Fatal(limit, n, err)
			}
			empty(t, path)
		}
		in := strings.NewReader(strings.Repeat("x", limit))
		if meta, err := local.Put(t.Context(), key, in); err != nil || meta.Size != int64(limit) {
			t.Fatal(meta, err)
		}
	}
}
