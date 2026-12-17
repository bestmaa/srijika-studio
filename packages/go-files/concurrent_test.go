package files

import (
	"strings"
	"testing"
)

func TestCreateOnly(t *testing.T) {
	local, _ := store(t, 0)
	ctx := t.Context()
	result := make(chan error, 16)
	for i := 0; i < cap(result); i++ {
		go func() {
			_, err := local.Put(ctx, key, strings.NewReader("one owner"))
			result <- err
		}()
	}
	writes := 0
	for i := 0; i < cap(result); i++ {
		if err := <-result; err == nil {
			writes++
		} else if err != ErrExists {
			t.Error(err)
		}
	}
	if writes != 1 {
		t.Fatal(writes)
	}
}
