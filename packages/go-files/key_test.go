package files

import (
	"io"
	"strings"
	"testing"
)

func TestKeys(t *testing.T) {
	local, path := store(t, 0)
	ctx := t.Context()
	for _, bad := range []string{"", "../" + key, key + "/", key + "\n", key[1:], strings.ToUpper(key), strings.ReplaceAll(key, "-", "")} {
		_, p := local.Put(ctx, bad, strings.NewReader("x"))
		_, g := local.Get(ctx, bad, io.Discard)
		_, s := local.Stat(ctx, bad)
		for _, err := range []error{p, g, s, local.Delete(ctx, bad)} {
			if err != ErrInvalid {
				t.Errorf("key %q error %v", bad, err)
			}
		}
	}
	empty(t, path)
}
