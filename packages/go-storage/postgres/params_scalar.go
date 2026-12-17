package postgres

import (
	"regexp"
	"strings"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func uuidParam(value string) (any, error) {
	var id pgtype.UUID
	if id.Scan(value) != nil || !strings.EqualFold(value, id.String()) {
		return nil, storage.ErrInvalid
	}
	return id, nil
}

var instant = regexp.MustCompile("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$")

func timeParam(value string) (any, error) {
	t, err := time.Parse(time.RFC3339Nano, value)
	utc := t.UTC()
	if err != nil || !instant.MatchString(value) || utc.Year() < 0 || utc.Year() > 9999 {
		return nil, storage.ErrInvalid
	}
	return utc.Truncate(time.Millisecond), nil
}
