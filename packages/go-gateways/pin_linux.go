package gateways

import (
	"os"
	"os/exec"
)

// Execute the verified inode even if a deployment replaces the path at launch.
func pin(cmd *exec.Cmd, original os.FileInfo) bool {
	file, err := os.Open(cmd.Path)
	if err != nil {
		return false
	}
	current, err := file.Stat()
	if err != nil || !os.SameFile(original, current) {
		file.Close()
		return false
	}
	cmd.ExtraFiles = []*os.File{file}
	cmd.Path = "/proc/self/fd/3"
	return true
}
