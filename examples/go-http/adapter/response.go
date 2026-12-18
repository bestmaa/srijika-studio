package adapter

import (
	"net/http"

	"srijika.local/service/model"
)

func recoverReply(w http.ResponseWriter) {
	if recover() != nil {
		Reject(w, 500)
	}
}

func respond(w http.ResponseWriter, reply model.Reply) {
	switch reply.Status {
	case 200, 201, 204, 400, 403, 404, 409:
		send(w, reply.Status, reply.Body)
	case 500:
		if body, ok := reply.Body.(map[string]string); ok && len(body) == 1 && body["error"] == "Operation failed." {
			send(w, 500, map[string]string{"error": "Operation failed."})
			return
		}
		Reject(w, 500)
	default:
		Reject(w, reply.Status)
	}
}
