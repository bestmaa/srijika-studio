package main

import (
	"bytes"
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

const content = "A private receipt"

func verify(ctx context.Context, service *documents) error {
	if service.read(ctx, "visitor", fileID, io.Discard) != files.ErrDenied {
		return files.ErrUnavailable
	}
	var receipt bytes.Buffer
	if err := service.read(ctx, "owner", fileID, &receipt); err != nil {
		return err
	}
	if receipt.String() != content {
		return files.ErrUnavailable
	}
	return nil
}

func record(_ context.Context, id, key string, meta files.Metadata) error {
	if id != fileID || key != objectKey || meta.Size != int64(len(content)) {
		return files.ErrUnavailable
	}
	return nil
}
