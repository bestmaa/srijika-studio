package main

import (
	"context"
	"strings"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func abort(ctx context.Context, service *documents) error {
	failure := func(context.Context, string, string, files.Metadata) error { return files.ErrUnavailable }
	err := service.upload(ctx, "owner", strings.NewReader(content), failure)
	if err != files.ErrUnavailable {
		return files.ErrUnavailable
	}
	if _, err = service.store.Stat(ctx, objectKey); err != files.ErrMissing {
		return files.ErrUnavailable
	}
	return nil
}

func seed(ctx context.Context, service *documents) error {
	if err := abort(ctx, service); err != nil {
		return err
	}
	if err := service.upload(ctx, "owner", strings.NewReader(content), record); err != nil {
		return err
	}
	return verify(ctx, service)
}
