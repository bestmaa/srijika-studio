package postgres

import (
	"testing"
	"time"
)

func TestLimits(t *testing.T) {
	var s Settings
	if !s.defaults() || s != (Settings{MaxSize: 8, Wait: 2 * time.Second, Timeout: 10 * time.Second}) {
		t.Fatal("pool defaults changed")
	}
	for _, v := range []Settings{
		{MaxSize: -1}, {MaxSize: 1025}, {Wait: -1}, {Wait: time.Microsecond},
		{Timeout: time.Nanosecond}, {Timeout: 24*time.Hour + 1},
	} {
		if v.defaults() {
			t.Fatal("accepted invalid settings")
		}
	}
	for _, sql := range []string{"", "commit", "/* rollback */ COMMIT", "SET ROLE owner", "BEGIN", "DROP SCHEMA data", "SELECT 1\x00"} {
		if statement(sql) {
			t.Fatal("accepted unsupported statement")
		}
	}
}
