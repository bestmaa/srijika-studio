package operations

import (
	"encoding/json"
	"unicode/utf8"
)

func (req Request) validate() error {
	if len(req.Body) > 1<<20 {
		return problem(413, "Request too large.")
	}
	if len(req.Body) > 0 && (!json.Valid(req.Body) || !utf8.Valid(req.Body) || req.Method == "GET" || req.Method == "DELETE") {
		return problem(400, "Invalid input.")
	}
	return nil
}
