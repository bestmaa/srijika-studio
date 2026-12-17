package identity

import (
	"strings"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestUsernames(t *testing.T) {
	for _, name := range []string{"A.b_C-7", strings.Repeat("B", 64)} {
		if value, err := username(storage.Row{"username": name}); err != nil || value != strings.ToLower(name) {
			t.Fatal("valid account rejected")
		}
	}
	for _, name := range []string{"a ", "a/b", "9name", ".first", "aé", strings.Repeat("a", 65)} {
		if _, err := username(storage.Row{"username": name}); err == nil {
			t.Fatal("invalid username accepted")
		}
	}
}
