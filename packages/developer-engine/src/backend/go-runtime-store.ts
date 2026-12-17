export const goStore = String.raw`package service

import (
	"context"
	"maps"
	"sync"
)

// Row contains the complete resource record, including private scalar fields.
type Row map[string]any
type Rows map[string]Row

// Repository supplies an exclusive snapshot keyed by record UUID.
// Apply changes only after the callback succeeds and the context is still active.
type Repository interface {
	Transaction(context.Context, string, func(Rows) error) error
}

// Memory keeps independent per-resource snapshots until process exit.
type Memory struct{ tables sync.Map }

func NewMemory() *Memory { return &Memory{} }

type table struct {
	gate chan struct{}
	rows Rows
}

func snapshot(rows Rows) Rows {
	copy := make(Rows, len(rows))
	for id, row := range rows {
		copy[id] = maps.Clone(row)
	}
	return copy
}

func (m *Memory) Transaction(ctx context.Context, resource string, task func(Rows) error) error {
	value, _ := m.tables.LoadOrStore(resource, &table{gate: make(chan struct{}, 1)})
	current := value.(*table)
	select {
	case current.gate <- struct{}{}:
		defer func() { <-current.gate }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	pending := snapshot(current.rows)
	if err := task(pending); err != nil {
		return err
	}
	// Keep a retained callback map from changing committed records after return.
	next := snapshot(pending)
	if err := ctx.Err(); err != nil {
		return err
	}
	current.rows = next
	return nil
}
`;

export const goExecute = String.raw`package service

import (
	"context"
	"maps"

	"srijika.local/service/model"
)

// Never trust incomplete, extra or re-keyed rows from a repository or action.
func (route Route) checked(id string, row Row) (Row, error) {
	if len(row) != len(route.Fields) || row["id"] != id {
		return nil, errInternal
	}
	result := make(Row, len(row))
	for name, field := range route.Fields {
		value, exists := row[name]
		normalized, ok := field.normalize(value)
		if !exists || !ok {
			return nil, errInternal
		}
		result[name] = normalized
	}
	return result, nil
}

func (route Route) project(row Row) Row {
	result := Row{}
	for name, field := range route.Fields {
		if !field.Private {
			result[name] = row[name]
		}
	}
	return result
}

func (route Route) execute(ctx context.Context, call model.Call, input Row, query string, rows Rows) (any, error) {
	if route.Operation == "list" {
		return route.list(ctx, query, rows)
	}
	id := call.ID
	var row Row
	if route.Operation == "create" {
		key, err := newID()
		if err != nil {
			return nil, err
		}
		if _, exists := rows[key]; exists {
			return nil, model.ErrConflict
		}
		id = key
		row = make(Row, len(route.Fields))
		for name := range route.Fields {
			row[name] = nil
		}
		row["id"] = id
	} else {
		existing, ok := rows[id]
		if !ok {
			return nil, model.ErrNotFound
		}
		checked, err := route.checked(id, existing)
		if err != nil {
			return nil, err
		}
		row = checked
	}

	switch route.Operation {
	case "read":
		return Row{"data": route.project(row)}, nil
	case "delete":
		delete(rows, id)
		return nil, nil
	case "create", "update":
		maps.Copy(row, input)
	default:
		updated, err := applyAction(ctx, call, row)
		if err != nil {
			return nil, err
		}
		row = updated
	}
	next, err := route.checked(id, row)
	if err != nil {
		return nil, err
	}
	rows[id] = next
	return Row{"data": route.project(next)}, nil
}
`;
