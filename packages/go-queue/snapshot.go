package queue

import "os"

const (
	pendingFile = ".queue.next"
	stateFile   = "queue.json"
)

type snapshot struct {
	root      *os.Root
	lock      *os.File
	uncertain bool
}

func (s *snapshot) close() error {
	rootErr := s.root.Close()
	if s.lock.Close() != nil || rootErr != nil {
		return ErrUnavailable
	}
	return nil
}
