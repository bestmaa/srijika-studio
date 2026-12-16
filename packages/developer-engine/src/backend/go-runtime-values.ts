export const goInput = String.raw`package service

import (
	"bytes"
	"encoding/json"
	"unicode/utf8"

	"srijika.local/service/model"
)

func (route Route) prepare(call *model.Call) (Row, error) {
	body := bytes.TrimSpace(call.Input)
	if route.Method != "POST" && route.Method != "PATCH" {
		if len(body) != 0 && string(body) != "null" {
			return nil, model.ErrInvalid
		}
		return nil, nil
	}
	custom := route.Action != ""
	if custom && route.Input == nil && len(body) == 0 {
		body = []byte("{}")
	}
	if len(body) == 0 || body[0] != '{' || !utf8.Valid(body) || !json.Valid(body) {
		return nil, model.ErrInvalid
	}

	var values Row
	if !custom || route.Input != nil {
		if json.Unmarshal(body, &values) != nil {
			return nil, model.ErrInvalid
		}
		if err := route.checkInput(values, custom); err != nil {
			return nil, err
		}
		normalized, err := json.Marshal(values)
		if err != nil {
			return nil, errInternal
		}
		body = normalized
	}
	call.Input = body
	if err := validateInput(route.Resource, route.Operation, body); err != nil {
		return nil, model.ErrInvalid
	}
	return values, nil
}

func (route Route) checkInput(values Row, custom bool) error {
	fields := route.Fields
	if custom {
		fields = route.Input
	}
	update := route.Operation == "update"
	if update && len(values) == 0 {
		return model.ErrInvalid
	}
	for name, value := range values {
		field, exists := fields[name]
		if !exists || (!custom && (!field.Writable || field.Private || field.Primary)) {
			return model.ErrInvalid
		}
		normalized, ok := field.normalize(value)
		if !ok {
			return model.ErrInvalid
		}
		values[name] = normalized
	}
	if !update {
		for name, field := range fields {
			if field.Required && !field.Primary && values[name] == nil {
				return model.ErrInvalid
			}
		}
	}
	return nil
}
`;

export const goValues = String.raw`package service

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	hyphenated = regexp.MustCompile("^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$")
	instant    = regexp.MustCompile("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$")
)

func identifier(value string) (string, bool) {
	if !hyphenated.MatchString(value) {
		return "", false
	}
	return strings.ToLower(value), true
}

func newID() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", errInternal
	}
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:]), nil
}

func timestamp(value string) (string, bool) {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil || !instant.MatchString(value) {
		return "", false
	}
	utc := parsed.UTC()
	if utc.Year() < 0 || utc.Year() > 9999 {
		return "", false
	}
	return utc.Format("2006-01-02T15:04:05.000Z"), true
}

func integer(value any) (int32, bool) {
	switch v := value.(type) {
	case int32:
		return v, true
	case int:
		return int32(v), v >= math.MinInt32 && v <= math.MaxInt32
	case int64:
		return int32(v), v >= math.MinInt32 && v <= math.MaxInt32
	case json.Number:
		n, err := v.Float64()
		if err == nil {
			return integer(n)
		}
	case float64:
		return int32(v), math.Trunc(v) == v && v >= math.MinInt32 && v <= math.MaxInt32
	}
	return 0, false
}

func (f Field) normalize(value any) (any, bool) {
	if value == nil {
		return nil, !f.Required && !f.Primary
	}
	if f.Kind == "integer" {
		return integer(value)
	}
	switch v := value.(type) {
	case bool:
		return v, f.Kind == "boolean"
	case string:
		switch f.Kind {
		case "text":
			return v, utf8.ValidString(v)
		case "uuid":
			return identifier(v)
		case "timestamp":
			return timestamp(v)
		}
	}
	return nil, false
}
`;
