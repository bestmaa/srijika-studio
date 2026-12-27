package main

import (
	"net/http"
	"strconv"
)

var media = map[string]string{
	"index.html": "text/html; charset=utf-8",
	"admin.js":   "text/javascript; charset=utf-8",
	"team.js":    "text/javascript; charset=utf-8",
	"graph.js":   "text/javascript; charset=utf-8",
	"admin.css":  "text/css; charset=utf-8",
	"admin.json": "application/json",
}

const panelPolicy = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'"

func sendAsset(w http.ResponseWriter, r *http.Request, name string, data []byte) {
	w.Header().Set("Content-Type", media[name])
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", panelPolicy)
	w.WriteHeader(200)
	if r.Method != "HEAD" {
		_, _ = w.Write(data)
	}
}
