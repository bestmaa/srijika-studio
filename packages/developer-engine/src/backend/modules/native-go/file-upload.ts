import { owner } from './owner.js';

export const fileupload = {
  'owner.go': owner('fileupload'),
  'storage.go': String.raw`package fileupload

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Storage.Create publishes a private, create-only object. Delete is idempotent.
type Storage interface {
	Create(ctx context.Context, key string, data []byte) error
	Delete(ctx context.Context, key string) error
}
type File struct {
	ID, MIME string
	Size     int32
	key      string
}

// Rollback is only for a confirmed abort. Reconcile uncertain commits first.
func (f File) Rollback(ctx context.Context, store Storage) error {
	if f.key == "" || store == nil {
		return storage.ErrInvalid
	}
	if store.Delete(ctx, f.key) != nil {
		return storage.ErrUnavailable
	}
	return nil
}
`,
  'upload.go': String.raw`package fileupload

import (
	"context"

	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Upload returns a receipt. Retain it until the surrounding transaction settles.
func Upload(ctx context.Context, tx storage.Transaction, user *identity.User, store Storage, mime string, data []byte) (File, error) {
	if err := owner(tx, user); err != nil {
		return File{}, err
	}
	if store == nil || !valid(mime, data) {
		return File{}, storage.ErrInvalid
	}
	if ctx.Err() != nil {
		return File{}, storage.ErrCancelled
	}
	f := File{MIME: mime, Size: int32(len(data)), key: objectKey()}
	if store.Create(ctx, f.key, data) != nil {
		return File{}, storage.ErrUnavailable
	}
	if err := f.insert(tx); err != nil {
		return File{}, f.undo(ctx, store, err)
	}
	return f, nil
}
`,
  'validate.go': String.raw`package fileupload

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"unicode/utf8"
)

func valid(mime string, data []byte) bool {
	if len(data) == 0 || len(data) > 524288 {
		return false
	}
	switch mime {
	case "image/png":
		return len(data) > 32 && bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n"))
	case "text/plain":
		return !bytes.Contains(data, []byte{0}) && utf8.Valid(data)
	}
	return false
}

func objectKey() string {
	var id [16]byte
	rand.Read(id[:])
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:])
}
`,
  'insert.go': String.raw`package fileupload

import (
	"context"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (f *File) insert(tx storage.Transaction) error {
	const sql = "INSERT INTO srijika_data.uploads(object_key,mime,size,published) VALUES($1,$2,$3,0) RETURNING id"
	rows, err := tx.Query(sql, f.key, f.MIME, f.Size)
	if err != nil {
		return err
	}
	if len(rows) == 1 {
		f.ID, _ = rows[0]["id"].(string)
	}
	if f.ID == "" {
		return storage.ErrDatabase
	}
	return nil
}

func (f File) undo(ctx context.Context, store Storage, cause error) error {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := f.Rollback(cleanup, store); err != nil {
		return err
	}
	return cause
}
`,
};
