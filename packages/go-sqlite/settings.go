package sqlite

import (
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func valid(s *postgres.Settings) bool {
	if s.Wait == 0 {
		s.Wait = 2 * time.Second
	}
	if s.Timeout == 0 {
		s.Timeout = 10 * time.Second
	}
	span := func(d time.Duration) bool { return d >= time.Millisecond && d <= 24*time.Hour }
	return span(s.Timeout) && span(s.Wait) && s.MaxSize >= 0 && s.MaxSize <= 1024
}
