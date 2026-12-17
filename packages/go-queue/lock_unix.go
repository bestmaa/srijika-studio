//go:build linux || darwin || freebsd || openbsd || netbsd || dragonfly

package queue

import (
	"os"
	"syscall"
)

func exclusive(dir *os.File) bool {
	return syscall.Flock(int(dir.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil
}

func singleLink(info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Nlink == 1
}
