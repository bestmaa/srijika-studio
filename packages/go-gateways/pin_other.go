//go:build !linux

package gateways

import (
	"os"
	"os/exec"
)

func pin(cmd *exec.Cmd, original os.FileInfo) bool { return true }
