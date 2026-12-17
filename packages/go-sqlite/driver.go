//go:build cgo

package sqlite

import (
	"errors"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/mattn/go-sqlite3"
)

const enabled = true

func driverError(err error) error {
	var detail sqlite3.Error
	if errors.As(err, &detail) {
		return sqliteError(detail)
	}
	return storage.ErrDatabase
}
