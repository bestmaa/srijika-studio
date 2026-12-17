//go:build !unix

package gateways

import "os/exec"

func protect(cmd *exec.Cmd) {}
