package postgres

import (
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

type sampleRows struct {
	pgx.Rows
	fields       []pgconn.FieldDescription
	raw          [][]byte
	closed, read bool
	err          error
}

func (r *sampleRows) FieldDescriptions() []pgconn.FieldDescription { return r.fields }
func (r *sampleRows) TypeMap() *pgtype.Map                         { return pgtype.NewMap() }
func (r *sampleRows) Close()                                       { r.closed = true }
func (r *sampleRows) Err() error                                   { return r.err }
func (r *sampleRows) RawValues() [][]byte                          { return r.raw }
func (r *sampleRows) Next() bool {
	if r.read {
		return false
	}
	r.read = true
	return true
}

func binaryField(oid uint32) pgconn.FieldDescription {
	return pgconn.FieldDescription{Name: "value", DataTypeOID: oid, Format: pgtype.BinaryFormatCode}
}
