package adapter

import (
	"encoding/json"
	"net/http"
)

func send(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", "private, no-store")
	if status == 204 {
		w.Header().Del("Content-Type")
		w.WriteHeader(status)
		return
	}
	data, err := json.Marshal(body)
	if err != nil {
		Reject(w, 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}
