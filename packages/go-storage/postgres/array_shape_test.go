package postgres

import (
	"math"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestArrayShapes(t *testing.T) {
	checkCodec(t, pgtype.TextArrayOID, nil, nil)
	checkCodec(t, pgtype.TextArrayOID, storage.Array{}, storage.Array{Elements: []any{}, Dimensions: []storage.Dimension{}})
	checkCodec(t, pgtype.TextArrayOID, storage.Array{Elements: []any{"x,y"}}, storage.Array{Elements: []any{"x,y"}, Dimensions: []storage.Dimension{{Length: 1, LowerBound: 1}}})
	dims := []storage.Dimension{{Length: 1, LowerBound: 2}, {Length: 2, LowerBound: -3}}
	a := storage.Array{Elements: []any{"", nil}, Dimensions: dims}
	checkCodec(t, pgtype.TextArrayOID, a, a)
	for _, invalid := range []storage.Array{
		{Elements: []any{"x"}, Dimensions: dims},
		{Dimensions: []storage.Dimension{{Length: -2}}},
		{Elements: []any{"x", "y"}, Dimensions: []storage.Dimension{{Length: 2, LowerBound: math.MaxInt32}}},
		{Elements: []any{a}},
		{Elements: []any{"\x00"}},
		{Elements: []any{true, int32(1)}},
	} {
		if _, err := parameter(invalid); err != storage.ErrInvalid {
			t.Fatal("accepted invalid array", invalid)
		}
	}
}
