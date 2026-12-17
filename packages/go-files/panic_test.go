package files

import "testing"

func TestUnwoundUpload(t *testing.T) {
	local, path := store(t, 0)
	source := reader(func([]byte) (int, error) { panic("source stopped") })
	defer func() {
		if recover() != "source stopped" {
			t.Fatal("unexpected stream result")
		}
		empty(t, path)
	}()
	local.Put(t.Context(), key, source)
}
