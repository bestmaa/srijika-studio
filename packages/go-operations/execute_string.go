package operations

import (
	"strings"
	"unicode/utf8"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func stringValue(kind string, value any) (any, bool) {
	var text string
	switch v := value.(type) {
	case storage.UUID:
		return v, kind == "uuid" && validUUID(string(v))
	case storage.Timestamp:
		return v, kind == "timestamp" && validInstant(string(v))
	case string:
		text = v
	default:
		return nil, false
	}
	switch kind {
	case "uuid":
		return storage.UUID(text), validUUID(text)
	case "timestamp":
		return storage.Timestamp(text), validInstant(text)
	}
	return text, utf8.ValidString(text) && !strings.ContainsRune(text, 0)
}
