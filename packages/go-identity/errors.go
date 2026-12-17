package identity

import (
	"errors"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func failed(err error) Outcome {
	var f failure
	if errors.As(err, &f) {
		return reject(f.status, f.message)
	}
	switch storage.Status(err) {
	case 400:
		return reject(400, "Invalid value.")
	case 403:
		return reject(403, "Operation forbidden.")
	case 404:
		return reject(404, "Record not found.")
	case 409:
		return reject(409, "The operation conflicts with existing data.")
	case 503:
		return reject(503, "Service busy.")
	case 504:
		return reject(504, "Request cancelled.")
	}
	return reject(500, "Operation failed.")
}
