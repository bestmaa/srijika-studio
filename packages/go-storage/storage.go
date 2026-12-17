// Package storage defines the driver-independent Go transaction boundary.
package storage

import "context"

type Row map[string]any
type UUID string
type Timestamp string

// Transaction is valid only during the enclosing callback.
// Bind values to $1, $2, ... in a single trusted SQL statement.
type Transaction interface {
	Query(sql string, args ...any) ([]Row, error)
	Exec(sql string, args ...any) (int64, error)
}

// Database starts a fresh unit of work for each call.
// Commit only after a successful callback and while the context remains active.
type Database interface {
	Transaction(ctx context.Context, action func(Transaction) error) error
	Close()
}
