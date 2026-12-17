package main

import (
	"net/http"
	"strings"
)

func (a *api) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.EscapedPath()
	id, match := strings.CutPrefix(path, strings.TrimSuffix(a.read.Path, ":id"))
	read := match && id != "" && !strings.Contains(id, "/") && r.Method == a.read.Method
	create := path == a.create.Path && r.Method == a.create.Method
	if !read && !create {
		fail(w, 404, "Unknown operation.")
		return
	}
	if !allowed(w, r) {
		return
	}
	if read {
		a.readOrder(w, id)
		return
	}
	a.createOrder(w, r)
}
