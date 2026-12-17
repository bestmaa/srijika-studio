package gateways

import (
	"context"
	"os"
	"path/filepath"
)

func native(root, name string) (transport, error) {
	root, err := filepath.Abs(root)
	if err != nil || !local(name) {
		return nil, configuration
	}
	path := filepath.Join(root, name)
	original, ok := executable(path)
	if !ok {
		return nil, configuration
	}
	return func(ctx context.Context, frame []byte) ([]byte, error) {
		current, ok := executable(path)
		if !ok || !os.SameFile(original, current) {
			return nil, stopped
		}
		return launch(ctx, root, path, original, frame)
	}, nil
}
