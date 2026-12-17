package main

import (
	"encoding/json"
	"net/http"
)

func respond(w http.ResponseWriter, status int, body row) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func fail(w http.ResponseWriter, status int, message string) {
	respond(w, status, row{"error": message})
}

func (a *api) readOrder(w http.ResponseWriter, key string) {
	id, ok := identifier(key)
	if !ok {
		fail(w, 400, "Invalid input.")
		return
	}
	data := a.store.lookup(id)
	if data == nil {
		fail(w, 404, "Record not found.")
		return
	}
	respond(w, a.read.Success, row{"data": data})
}
