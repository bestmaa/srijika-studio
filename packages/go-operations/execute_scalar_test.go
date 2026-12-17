package operations

import (
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestTypedScalars(t *testing.T) {
	fields := map[string]Field{"stamp": {Type: "timestamp"}, "note": {Type: "text"}, "id": {Type: "uuid", Primary: true}}
	for _, v := range []struct {
		key   string
		value any
	}{
		{"stamp", "2025-02-29T00:00:00Z"}, {"stamp", "2026-01-01T00:00:00+24:00"},
		{"id", nil}, {"id", "00000000000000000000000000000000"}, {"note", "\x00"},
	} {
		if _, err := parameter(fields, v.key, v.value); err == nil {
			t.Errorf("accepted invalid %s", v.key)
		}
	}
	stamp := "2026-01-01T00:00:00.123456+05:30"
	if got, err := parameter(fields, "stamp", stamp); err != nil || got != storage.Timestamp(stamp) {
		t.Fatal("timestamp lost precision or type")
	}
}
