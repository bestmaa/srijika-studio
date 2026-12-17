package files

import (
	"errors"
	"io"
	"testing"
)

type writer func([]byte) (int, error)

func (w writer) Write(b []byte) (int, error) { return w(b) }

func TestBrokenStreams(t *testing.T) {
	local, path := store(t, 0)
	for _, source := range []reader{
		func(p []byte) (int, error) { return len(p) + 1, nil },
		func([]byte) (int, error) { return 0, nil },
		func([]byte) (int, error) { return 1, errors.New("private credentials") },
	} {
		if _, err := local.Put(t.Context(), key, source); err != ErrUnavailable {
			t.Errorf("incorrect failure category")
		}
		empty(t, path)
	}
	if _, err := local.Get(t.Context(), key, io.Discard); err != ErrMissing {
		t.Fatal(err)
	}
	if _, err := local.Stat(t.Context(), key); err != ErrMissing {
		t.Fatal(err)
	}
}
