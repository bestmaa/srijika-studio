package main

import (
	"errors"
	"net/http"
	"os"
)

var invalidDist = errors.New("invalid static admin build")

func (a *app) static(next http.Handler) (http.Handler, error) {
	dir := os.Getenv("SRIJIKA_ADMIN_DIST")
	if !a.admin || dir == "" {
		return next, nil
	}
	files := make(map[string][]byte)
	for name := range media {
		data, err := readAsset(dir, name)
		if err != nil {
			return nil, invalidDist
		}
		files[name] = data
	}
	mount, err := adminMount(files["admin.json"])
	if err != nil {
		return nil, invalidDist
	}
	return panel(mount, files, next), nil
}
