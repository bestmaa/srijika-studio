package sqlite

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func parameter(value any) (any, error) {
	switch v := value.(type) {
	case nil, bool, int32, int64, []byte:
		return value, nil
	case string:
		if utf8.ValidString(v) && !strings.ContainsRune(v, 0) {
			return v, nil
		}
	case json.RawMessage:
		if utf8.Valid(v) && json.Valid(v) {
			return string(v), nil
		}
	case storage.UUID:
		return uuid(string(v))
	case storage.Timestamp:
		return timestamp(string(v), "2006-01-02T15:04:05.000000Z")
	}
	return nil, storage.ErrInvalid
}
