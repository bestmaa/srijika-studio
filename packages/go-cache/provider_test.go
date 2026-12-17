package cache

import "testing"

func TestStoreIsolationAndEviction(t *testing.T) {
	for _, p := range []Provider{NewMemory(1), NewSlots(1)} {
		x, y := Key{Record: [32]byte{1}}, Key{Record: [32]byte{2}}
		write := func(k Key) {
			e := Entry{Key: k, Values: Row{"id": 1}}
			if err := p.Write(t.Context(), e); err != nil {
				t.Fatal(err)
			}
			e.Values["id"] = 2
		}
		write(x)
		checkKey(t, p, x, true)
		write(y)
		checkKey(t, p, x, false)
		checkKey(t, p, y, true)
		if err := p.Invalidate(t.Context(), y.Record); err != nil {
			t.Fatal(err)
		}
		checkKey(t, p, y, false)
	}
}
