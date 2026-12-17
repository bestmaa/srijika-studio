package main

import (
	"os"
	"path/filepath"
	"regexp"
)

var validBrand = regexp.MustCompile(`^[^\p{Cc}]{1,120}$`)

var nonBlank = regexp.MustCompile(`[^\s\p{Z}\x{FEFF}]`)
var adminPath = regexp.MustCompile(`^(/[a-z0-9-]+)+$`)
var apiPath = regexp.MustCompile(`^/(api|readyz)(/|$)`)

func validMount(mount string) bool {
	return len(mount) <= 160 && adminPath.MatchString(mount) && !apiPath.MatchString(mount)
}

func validFile(dir, name string) (string, os.FileInfo, error) {
	path, err := filepath.Abs(filepath.Join(dir, name))
	if err != nil {
		return "", nil, invalidDist
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil || path != real {
		return "", nil, invalidDist
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > 1<<20 {
		return "", nil, invalidDist
	}
	return path, info, nil
}
