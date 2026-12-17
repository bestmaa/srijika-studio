package files

import "errors"

var (
	ErrInvalid     = errors.New("invalid object key")
	ErrDenied      = errors.New("file access denied")
	ErrMissing     = errors.New("file not found")
	ErrExists      = errors.New("file already exists")
	ErrSize        = errors.New("invalid file size")
	ErrCancelled   = errors.New("transfer cancelled")
	ErrUnavailable = errors.New("storage unavailable")
)
