package main

import (
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

const (
	fileID    = "9a9451cb-723c-403f-a3ef-a6b9cee05948"
	objectKey = "b4af4d3a-cdfa-4017-b91f-a53dc37b14a3"
)

type documents struct {
	store files.Provider
	owner string
}

func (d *documents) read(ctx context.Context, actor, id string, dst io.Writer) error {
	if actor == "" || actor != d.owner || id != fileID {
		return files.ErrDenied
	}
	_, err := d.store.Get(ctx, objectKey, dst)
	return err
}
