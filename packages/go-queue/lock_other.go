//go:build !linux && !darwin && !freebsd && !openbsd && !netbsd && !dragonfly

package queue

import "os"

// Reject durable opens where the required file locking is unavailable.
func exclusive(*os.File) bool     { return false }
func singleLink(os.FileInfo) bool { return false }
