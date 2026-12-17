package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"strings"
	"testing"
)

func TestCookieShape(t *testing.T) {
	raw := random(32)
	read := func(cookie string) string {
		return token(operations.Request{Headers: map[string]string{"cookie": cookie}})
	}
	pair := "sj_session=" + raw
	if read("a=x; "+pair+"; b=z") != raw {
		t.Fatal("missing session")
	}
	for _, value := range []string{pair + "; " + pair, pair + "; sj_session=", "sj_session=; " + pair, "x" + pair, pair + "0", "sj_session=" + strings.Repeat("G", 64)} {
		if read(value) != "" {
			t.Fatal("invalid session accepted")
		}
	}
	if !strings.HasSuffix(cookie("", 0, false), "; Secure") || strings.Contains(cookie(raw, 1, true), "Secure") {
		t.Fatal("unexpected cookie policy")
	}
}
