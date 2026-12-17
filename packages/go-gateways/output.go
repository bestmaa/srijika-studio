package gateways

import (
	"bytes"
	"context"
)

type responseLine struct {
	line   []byte
	done   bool
	cancel context.CancelFunc
}

func (r *responseLine) Write(p []byte) (int, error) {
	end := bytes.IndexByte(p, '\n')
	if r.done || (end >= 0 && end != len(p)-1) || len(r.line)+len(p) > maxFrame+1 {
		r.cancel()
		return 0, badReply
	}
	if end >= 0 {
		r.done = true
		r.line = append(r.line, p[:end]...)
	} else {
		r.line = append(r.line, p...)
	}
	return len(p), nil
}
