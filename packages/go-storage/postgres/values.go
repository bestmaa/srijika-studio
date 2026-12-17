package postgres

import (
	"strconv"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func canonical(value any) (any, error) {
	switch v := value.(type) {
	case bool, int16, int32, uint32, []byte:
		return v, nil
	case int64:
		return strconv.FormatInt(v, 10), nil
	case [16]byte:
		return (pgtype.UUID{Bytes: v, Valid: true}).String(), nil
	case string:
		if validText(v) {
			return v, nil
		}
	case time.Time:
		utc := v.UTC()
		if utc.Year() >= 0 && utc.Year() <= 9999 {
			return utc.Format("2006-01-02T15:04:05.000Z"), nil
		}
	}
	return nil, storage.ErrDatabase
}
