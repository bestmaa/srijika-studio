package main

import (
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

// Stream the same private key into the replacement while keeping the old copy.
func copyObject(ctx context.Context, from, to files.Provider) error {
	input, output := io.Pipe()
	done := make(chan error, 1)
	go func() {
		_, err := from.Get(ctx, objectKey, output)
		output.CloseWithError(err)
		done <- err
	}()
	_, err := to.Put(ctx, objectKey, input)
	input.CloseWithError(err)
	source := <-done
	if err != nil {
		return err
	}
	return source
}
