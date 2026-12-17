// Package cache provides opt-in read-through caching after live access checks.
package cache

import "context"

// Record identifies a single authoritative object.
type Record struct {
	Tenant   string
	Resource string
	ID       string
}

// Scope is recomputed for every request. Policy identifies the operation,
// record constraint and policy revision. Fields are an exact allowlist.
type Scope struct {
	Actor     string
	Policy    string
	Fields    []string
	Cacheable bool
}

type Row map[string]any
type Authorize func(context.Context, Record) (Scope, error)
type Load func(context.Context, Record, Scope) (Row, error)
