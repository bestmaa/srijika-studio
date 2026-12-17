package gateways

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"time"
)

func launch(parent context.Context, root, path string, original os.FileInfo, frame []byte) ([]byte, error) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	out := &responseLine{cancel: cancel}
	cmd := exec.CommandContext(ctx, path)
	cmd.Dir = root
	cmd.Env = []string{}
	cmd.Stdin = bytes.NewReader(append(frame, '\n'))
	cmd.Stdout = out
	cmd.WaitDelay = 100 * time.Millisecond
	protect(cmd)
	if !pin(cmd, original) {
		return nil, stopped
	}
	defer release(cmd)
	if err := cmd.Run(); err != nil || !out.done || ctx.Err() != nil {
		return nil, stopped
	}
	return out.line, nil
}
