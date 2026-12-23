package postgres

import (
	"encoding/json"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func scalarParam(arg any) (any, error) {
	switch v := arg.(type) {
	case nil, bool, int32, int64:
		return v, nil
	case string:
		if validText(v) {
			return v, nil
		}
	case json.RawMessage:
		if utf8.Valid(v) && json.Valid(v) {
			return append(json.RawMessage{}, v...), nil
		}
	case []byte:
		return append([]byte{}, v...), nil
	case storage.UUID:
		return uuidParam(string(v))
	case storage.Timestamp:
		return timeParam(string(v))
	}
	return nil, storage.ErrInvalid
}
