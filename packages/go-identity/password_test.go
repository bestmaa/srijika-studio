package identity

import (
	"strings"
	"testing"
)

func TestVerifierEncoding(t *testing.T) {
	// Count UTF-16 code units like the browser and the other services.
	pwd := strings.Repeat("🌍", 6)
	if _, err := hash(strings.Repeat("🌍", 129)); err == nil {
		t.Fatal("overlong password accepted")
	}
	first, err := hash(pwd)
	if err != nil || !matches(pwd, first) || matches(pwd+" ", first) {
		t.Fatal("verifier did not check the original bytes")
	}
	second, err := hash(pwd)
	if err != nil || first == second || len(first) != 177 {
		t.Fatal("invalid salt or key format")
	}
	if matches(pwd, "") || matches(pwd, strings.Replace(first, ":", "!", 1)) {
		t.Fatal("malformed verifier accepted")
	}
}
