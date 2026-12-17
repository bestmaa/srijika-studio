package gateways

import (
	"strings"
	"testing"
)

func TestScalars(t *testing.T) {
	s := shape{"label": "text", "enabled": "boolean"}
	label := strings.Repeat("á", 8192)
	if _, ok := s.validate(map[string]any{"label": label, "enabled": false}); !ok {
		t.Fatal("valid input")
	}
	for _, row := range []map[string]any{{"label": label + "x", "enabled": true}, {"label": "x", "enabled": "false"}} {
		if _, ok := s.validate(row); ok {
			t.Fatal("invalid input")
		}
	}
	if _, _, err := frame("a", map[string]any{"text": strings.Repeat("x", maxFrame)}); Status(err) != 400 {
		t.Fatal(err)
	}
}
