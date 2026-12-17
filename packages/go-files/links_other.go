//go:build !unix

package files

import "os"

// This local store requires private POSIX modes and Unix link counts.
func singleLink(os.FileInfo) bool { return false }
