package sqlite

import (
	"net/url"
	"path/filepath"
	"strconv"
	"time"
)

func safeFiles(path string) bool {
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		if !regular(path+suffix, suffix != "") {
			return false
		}
	}
	return true
}

func dsn(path string, wait time.Duration) string {
	name := filepath.ToSlash(path)
	if name[0] != '/' {
		name = "/" + name
	}
	file := url.URL{Scheme: "file", Path: name}
	file.RawQuery = "mode=rw&_foreign_keys=1&_txlock=immediate&_busy_timeout=" + strconv.FormatInt(wait.Milliseconds(), 10)
	return file.String()
}
