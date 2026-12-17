//go:build unix

package gateways

import (
	"syscall"
	"testing"
)

func reaped(t *testing.T, pid int) {
	if err := syscall.Kill(pid, 0); err != syscall.ESRCH {
		t.Fatal("worker remains alive", pid, err)
	}
}
