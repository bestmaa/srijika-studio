package sqlite

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func acquire(dir string) (func(), error) {
	path := filepath.Join(dir, "owner.lock")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if os.IsExist(err) {
		return nil, storage.ErrBusy
	}
	if err != nil {
		return nil, storage.ErrUnavailable
	}
	release := func() { unlock(path, f) }
	if _, err := fmt.Fprintln(f, os.Getpid()); err != nil {
		release()
		return nil, storage.ErrUnavailable
	}
	return release, nil
}
