package files

import (
	"bytes"
	"strings"
	"testing"
)

func TestLifecycle(t *testing.T) {
	local, path := store(t, 5)
	ctx := t.Context()
	info, err := local.Put(ctx, key, strings.NewReader("hello"))
	if err != nil || info.Size != 5 {
		t.Fatal(info, err)
	}
	if stat, err := local.Stat(ctx, key); err != nil || stat != info {
		t.Fatal(stat, err)
	}
	if _, err := local.Put(ctx, key, strings.NewReader("other")); err != ErrExists {
		t.Fatal(err)
	}
	var dst bytes.Buffer
	if got, err := local.Get(ctx, key, &dst); err != nil || got != info || dst.String() != "hello" {
		t.Fatal(got, err)
	}
	if local.Delete(ctx, key) != nil || local.Delete(ctx, key) != nil {
		t.Fatal("Delete must be idempotent")
	}
	empty(t, path)
}
