package sqlite

import "os"

func unlock(path string, lock *os.File) {
	held, _ := lock.Stat()
	lock.Close()
	live, _ := os.Lstat(path)
	if held != nil && live != nil && os.SameFile(held, live) {
		os.Remove(path)
	}
}
