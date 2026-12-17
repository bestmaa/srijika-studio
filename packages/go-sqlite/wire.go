package sqlite

import (
	"regexp"
	"strings"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

var uuidText = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
var instant = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$`)

func uuid(raw string) (string, error) {
	if !uuidText.MatchString(raw) {
		return "", storage.ErrInvalid
	}
	return strings.ToLower(raw), nil
}

func timestamp(raw string, layout string) (string, error) {
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil || !instant.MatchString(raw) || t.UTC().Year() < 0 || t.UTC().Year() > 9999 {
		return "", storage.ErrInvalid
	}
	return t.UTC().Format(layout), nil
}
