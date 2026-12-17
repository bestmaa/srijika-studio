//go:build !cgo

package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

const enabled = false

func driverError(err error) error { return storage.ErrConfiguration }
