package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func exercise(ctx context.Context, local files.Provider) error {
	service := &documents{store: local, owner: "owner"}
	if err := seed(ctx, service); err != nil {
		return err
	}
	next := replacement()
	if err := copyObject(ctx, local, next); err != nil {
		return err
	}
	// Verify through the same operation before changing the active provider.
	candidate := *service
	candidate.store = next
	if err := verify(ctx, &candidate); err != nil {
		return err
	}
	service.store = next
	return verify(ctx, service)
}
