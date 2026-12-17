package main

import (
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

type commit func(context.Context, string, string, files.Metadata) error

func (d *documents) upload(ctx context.Context, actor string, src io.Reader, save commit) error {
	if actor == "" || actor != d.owner {
		return files.ErrDenied
	}
	meta, err := d.store.Put(ctx, objectKey, src)
	if err != nil {
		return err
	}
	if err = save(ctx, fileID, objectKey, meta); err == nil {
		return nil
	}
	// Only compensate an object this operation successfully created.
	return d.compensate(ctx)
}
