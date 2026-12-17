package gateways

import (
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

func local(name string) bool {
	path := filepath.ToSlash(name)
	return fs.ValidPath(path) && filepath.IsLocal(name) && !strings.ContainsAny(path, "\\:\x00")
}

func executable(path string) (os.FileInfo, bool) {
	real, err := filepath.EvalSymlinks(path)
	if err != nil || real != path {
		return nil, false
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, false
	}
	if runtime.GOOS == "windows" {
		return info, strings.EqualFold(filepath.Ext(path), ".exe")
	}
	return info, info.Mode().Perm()&0111 != 0
}
