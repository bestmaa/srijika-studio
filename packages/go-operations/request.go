package operations

import (
	"encoding/json"
	"regexp"
)

type Request struct {
	Method  string
	Path    string
	Headers map[string]string
	Body    json.RawMessage
}
type Reply struct {
	Status int
	Body   any
}

var uuidPattern = regexp.MustCompile("(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

func validUUID(value string) bool { return uuidPattern.MatchString(value) }
