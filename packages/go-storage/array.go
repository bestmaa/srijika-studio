package storage

// Array retains row-major values, SQL NULL elements (nil) and custom bounds.
// Omit Dimensions to bind an ordinary one-based list. Use nil for SQL NULL.
type Array struct {
	Elements   []any
	Dimensions []Dimension
}

// Dimension describes one axis of a rectangular PostgreSQL array.
type Dimension struct {
	Length     int32
	LowerBound int32
}
