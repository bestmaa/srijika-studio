package queue

import (
	"errors"
	"os"
)

// A crash before rename may leave a private staging file. The old snapshot wins.
func (s *snapshot) discard() error {
	info, err := s.root.Lstat(pendingFile)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 || !singleLink(info) {
		return ErrUnavailable
	}
	if s.root.Remove(pendingFile) != nil {
		return ErrUnavailable
	}
	return nil
}
