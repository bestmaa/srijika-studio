package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func TestCommitFailure(t *testing.T) {
	for _, p := range providers(t) {
		ctx, cancel := context.WithCancel(t.Context())
		service := documents{store: p, owner: "owner"}
		save := func(context.Context, string, string, files.Metadata) error {
			cancel()
			return errors.New("private commit error")
		}
		err := service.upload(ctx, "owner", strings.NewReader(content), save)
		cancel()
		if err != files.ErrCancelled {
			t.Fatal("unexpected return")
		}
		if _, err := p.Stat(t.Context(), objectKey); err != files.ErrMissing {
			t.Fatal(err)
		}
	}
}
