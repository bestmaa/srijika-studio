//go:build cgo

package sqlite

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/mattn/go-sqlite3"
)

func sqliteError(e sqlite3.Error) error {
	switch e.ExtendedCode {
	case sqlite3.ErrConstraintCheck:
		return storage.ErrCheck
	case sqlite3.ErrConstraintForeignKey:
		return storage.ErrForeignKey
	case sqlite3.ErrConstraintUnique, sqlite3.ErrConstraintPrimaryKey:
		return storage.ErrUnique
	case sqlite3.ErrConstraintNotNull:
		return storage.ErrInvalid
	}
	switch e.Code {
	case sqlite3.ErrBusy, sqlite3.ErrLocked:
		return storage.ErrBusy
	case sqlite3.ErrInterrupt:
		return storage.ErrCancelled
	case sqlite3.ErrCantOpen:
		return storage.ErrUnavailable
	}
	return storage.ErrDatabase
}
