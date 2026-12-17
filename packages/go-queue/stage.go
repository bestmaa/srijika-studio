package queue

import (
	"os"
)

func (s *snapshot) stage(data []byte) error {
	f, err := s.root.OpenFile(pendingFile, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return ErrUnavailable
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if f.Close() != nil || err != nil {
		_ = s.discard()
		return ErrUnavailable
	}
	return nil
}
