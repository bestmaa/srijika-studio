package postgres

import (
	"encoding/json"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

// Scanning raw JSON keeps large numbers exact and distinguishes JSON null from SQL NULL.
func decodeJSON(types *pgtype.Map, oid uint32, format int16, raw []byte) (any, error) {
	var body []byte
	if types.Scan(oid, format, raw, &body) != nil || !utf8.Valid(body) || !json.Valid(body) {
		return nil, storage.ErrDatabase
	}
	return json.RawMessage(body), nil
}
