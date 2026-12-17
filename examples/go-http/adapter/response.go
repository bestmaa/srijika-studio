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
	default:
		Reject(w, reply.Status)
	}
}
