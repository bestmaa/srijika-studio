package adapter

import (
	"net/http"
)

var messages = map[int]string{
	400: "Invalid input.",
	404: "Unknown operation.",
	405: "Method not allowed.",
	413: "Request too large.",
	415: "Expected application/json.",
	500: "Internal error.",
	502: "Gateway worker stopped.",
	503: "Service busy.",
	504: "Request cancelled.",
}

// Reject sends a stable JSON error for adapter and router failures.
func Reject(w http.ResponseWriter, status int) {
	message, ok := messages[status]
	if !ok {
		status, message = 500, messages[500]
	}
	send(w, status, map[string]string{"error": message})
}
