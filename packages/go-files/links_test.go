package files

import "testing"

func checkLink(t *testing.T, l *Local) {
	t.Helper()
	if err := l.Delete(t.Context(), key); err != ErrUnavailable {
		t.Fatal(err)
	}
	if _, err := l.Stat(t.Context(), key); err != ErrUnavailable {
		t.Fatal(err)
	}
}
