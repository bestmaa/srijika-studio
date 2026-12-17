package postgres

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func stateError(code string) error {
	switch code {
	case "23505":
		return storage.ErrUnique
	case "23503":
		return storage.ErrForeignKey
	case "23514":
		return storage.ErrCheck
	case "23502", "22P02", "22003", "22007", "22008":
		return storage.ErrInvalid
	case "57014", "55P03":
		return storage.ErrTimeout
	case "53300", "57P03", "40001", "40P01":
		return storage.ErrBusy
	default:
		return storage.ErrDatabase
	}
}
