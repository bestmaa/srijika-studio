//go:build unix

package identity

import (
	"os"
	"syscall"
)

func owned(info os.FileInfo) bool {
	attrs, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(attrs.Uid) == os.Geteuid()
}
func openPrivate(root *os.Root, info os.FileInfo) (*os.Root, error) {
	dir, err := root.OpenRoot(".srijika")
	if err != nil {
		return nil, invalidProof()
	}
	actual, err := dir.Stat(".")
	if err != nil || !os.SameFile(info, actual) {
		dir.Close()
		return nil, invalidProof()
	}
	return dir, nil
}
