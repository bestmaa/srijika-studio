package operations

import (
	"encoding/json"
	"strings"
	"unicode/utf8"
)

func (req *Request) validate() error {
	if len(req.Body) > 1<<20 {
		return problem(413, "Request too large.")
	}
	if len(req.Body) > 0 && (!json.Valid(req.Body) || !utf8.Valid(req.Body) || req.Method == "GET" || req.Method == "DELETE") {
		return problem(400, "Invalid input.")
	}
	return req.NormalizeHeaders()
}

// NormalizeHeaders isolates the header map and rejects ambiguous credentials.
func (req *Request) NormalizeHeaders() error {
	headers := make(map[string]string, len(req.Headers))
	for name, value := range req.Headers {
		key := strings.ToLower(name)
		if _, duplicate := headers[key]; duplicate {
			return problem(400, "Invalid input.")
		}
		headers[key] = value
	}
	req.Headers = headers
	return nil
}
