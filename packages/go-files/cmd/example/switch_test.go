package main

import (
	"context"
	"io"
	"strings"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func TestProviderChange(t *testing.T) {
	if err := run(); err != nil {
		t.Fatal(err)
	}
}

func TestAuthorizationBeforeStorage(t *testing.T) {
	service := &documents{owner: "owner"}
	ctx := context.Background()
	if service.read(ctx, "guest", fileID, io.Discard) != files.ErrDenied {
		t.Fatal("guest read")
	}
	if service.read(ctx, "owner", "other", io.Discard) != files.ErrDenied {
		t.Fatal("different file")
	}
	if service.upload(ctx, "guest", strings.NewReader(content), record) != files.ErrDenied {
		t.Fatal("guest write")
	}
}
