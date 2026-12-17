package identity

import (
	"encoding/json"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"strings"
	"unicode/utf8"
)

func (l *Local) payload(req operations.Request) (storage.Row, error) {
	if !l.validOrigin(req) {
		return nil, problem(403, "Invalid request.")
	}
	if req.Method != "POST" {
		return nil, nil
	}
	kind, _, _ := strings.Cut(req.Headers["content-type"], ";")
	if kind != "application/json" {
		return nil, problem(415, "Invalid request.")
	}
	var body storage.Row
	if len(req.Body) > 1<<20 || !utf8.Valid(req.Body) || json.Unmarshal(req.Body, &body) != nil || body == nil {
		return nil, problem(400, "Invalid request.")
	}
	return body, nil
}
