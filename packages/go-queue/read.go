package queue

import (
	"errors"
	"io"
	"os"
)

func (s *snapshot) read() ([]byte, error) {
	info, err := s.root.Lstat(stateFile)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 || !singleLink(info) {
		return nil, ErrUnavailable
	}
	f, err := s.root.Open(stateFile)
	if err != nil {
		return nil, ErrUnavailable
	}
	defer f.Close()
	if opened, err := f.Stat(); err != nil || !os.SameFile(info, opened) {
		return nil, ErrUnavailable
	}
	data, err := io.ReadAll(io.LimitReader(f, maxSnapshot+1))
	if err != nil || len(data) == 0 || len(data) > maxSnapshot {
		return nil, ErrUnavailable
	}
	return data, nil
}
