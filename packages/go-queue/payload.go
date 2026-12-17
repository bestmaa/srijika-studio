package queue

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"
)

func validID(id string) bool {
	return len(id) <= 200 && utf8.ValidString(id) && strings.TrimSpace(id) != "" && strings.IndexFunc(id, unicode.IsControl) < 0
}

func payload[T any](data []byte) (T, error) {
	var value T
	if len(data) == 0 || len(data) > maxPayload || json.Unmarshal(data, &value) != nil {
		return value, ErrInvalid
	}
	canonical, err := json.Marshal(value)
	if err != nil || !bytes.Equal(data, canonical) {
		return value, ErrInvalid
	}
	return value, nil
}

func (e entry) valid() bool {
	return validID(e.ID) && e.MaxAttempts >= 1 && e.MaxAttempts <= 1000000 &&
		e.DeadlineMS > 0 && e.DeadlineMS <= maxTimeMS
}
