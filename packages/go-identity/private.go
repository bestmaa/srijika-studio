//go:build unix

package identity

import (
	"errors"
	"os"
)

func (l *Local) directory() (*os.Root, error) {
	root, err := os.OpenRoot(l.dir)
	if err != nil {
		return nil, invalidProof()
	}
	defer root.Close()
	if err := root.Mkdir(".srijika", 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, invalidProof()
	}
	info, err := root.Lstat(".srijika")
	if err != nil || !info.IsDir() || !owned(info) || info.Mode().Perm()&0022 != 0 {
		return nil, invalidProof()
	}
	return openPrivate(root, info)
}
