//go:build unix

package identity

import (
	"errors"
	"os"
)

func createProof(dir *os.Root) error {
	f, err := dir.OpenFile(proofName, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return invalidProof()
	}
	_, err = f.WriteString(random(24) + "\n")
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return invalidProof()
	}
	return nil
}
func (l *Local) clear() {
	if dir, err := l.directory(); err == nil {
		defer dir.Close()
		_ = dir.Remove(proofName)
	}
}
