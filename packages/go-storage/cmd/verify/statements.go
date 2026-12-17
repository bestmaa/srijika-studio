package main

import "github.com/bestmaa/srijika-studio/packages/go-storage"

type statement struct {
	sql  string
	args []any
	want error
}

const setParent = "UPDATE srijika_data.orders SET parent=$1"
const absent = storage.UUID("00000000-0000-4000-8000-000000000000")

var statements = map[string]statement{
	"unique":  {"INSERT INTO srijika_data.orders(note) VALUES ($1)", []any{note}, storage.ErrUnique},
	"foreign": {setParent, []any{absent}, storage.ErrForeignKey},
	"invalid": {setParent, []any{storage.UUID("invalid")}, storage.ErrInvalid},
	"check":   {"INSERT INTO public.positive(value) VALUES ($1)", []any{int32(-1)}, storage.ErrCheck},
	"commit":  {"COMMIT", nil, storage.ErrInvalid},
	"ddl":     {"CREATE TABLE srijika_data.forbidden (n integer)", nil, storage.ErrInvalid},
	"history": {"UPDATE srijika_meta.migrations SET checksum='invalid'", nil, storage.ErrDatabase},
}
