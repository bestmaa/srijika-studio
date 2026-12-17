package postgres

import "time"

type Settings struct {
	MaxSize       int
	Wait, Timeout time.Duration
}

func (s *Settings) defaults() bool {
	if s.MaxSize == 0 {
		s.MaxSize = 8
	}
	if s.Wait == 0 {
		s.Wait = 2 * time.Second
	}
	if s.Timeout == 0 {
		s.Timeout = 10 * time.Second
	}
	valid := func(d time.Duration) bool { return d >= time.Millisecond && d <= 24*time.Hour }
	return s.MaxSize >= 1 && s.MaxSize <= 1024 && valid(s.Wait) && valid(s.Timeout)
}
