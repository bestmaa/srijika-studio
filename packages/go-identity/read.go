//go:build unix

package identity

import (
	"io"
	"os"
	"syscall"
)

func readProof(dir *os.Root) (string, error) {
	entry, err := dir.Lstat(proofName)
	if err != nil || !entry.Mode().IsRegular() {
		return "", invalidProof()
	}
	f, err := dir.OpenFile(proofName, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return "", invalidProof()
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !os.SameFile(entry, info) || !owned(info) || info.Mode().Perm()&0077 != 0 ||
		info.Sys().(*syscall.Stat_t).Nlink != 1 || info.Size() != 49 {
		return "", invalidProof()
	}
	raw, err := io.ReadAll(io.LimitReader(f, 50))
	if err != nil || len(raw) != 49 || raw[48] != '\n' || !saltPattern.Match(raw[:48]) {
		return "", invalidProof()
	}
	return string(raw[:48]), nil
}
