import { goQuery } from './go-runtime-query.js';
import { goStore, goExecute } from './go-runtime-store.js';
import { goInput, goValues } from './go-runtime-values.js';

const goService = String.raw`package service

import (
	"context"
	"strings"

	"srijika.local/service/model"
)

type Field struct {
	Kind                                               string
	Primary, Required, Private, Writable, Filter, Sort bool
}

type Route struct {
	Method, Path, Resource, Operation, Policy, Action string
	Success                                           int
	Fields                                            map[string]Field
	Input                                             map[string]Field
}

// Operation exposes the declared permission key without exporting mutable routing state.
type Operation struct {
	Method, Path, Resource, Operation, Policy string
}

func Operations() []Operation {
	result := make([]Operation, len(routes))
	for i, r := range routes {
		result[i] = Operation{
			Method: r.Method, Path: r.Path, Resource: r.Resource,
			Operation: r.Operation, Policy: r.Policy,
		}
	}
	return result
}

type Service struct{ repository Repository }

func New(repository Repository) *Service {
	return &Service{repository: repository}
}

func match(method, path string) (Route, string, error) {
	parts := strings.Split(path, "/")
	for _, route := range routes {
		if method != route.Method {
			continue
		}
		pattern := strings.Split(route.Path, "/")
		if len(pattern) != len(parts) {
			continue
		}
		id, ok := "", true
		for i, key := range pattern {
			if key == ":id" && parts[i] != "" {
				id = parts[i]
			} else if key != parts[i] {
				ok = false
				break
			}
		}
		if ok {
			return route, id, nil
		}
	}
	return Route{}, "", errOperation
}

// Dispatch runs one operation. Only documented failures are returned to callers.
func (s *Service) Dispatch(ctx context.Context, req model.Request) (reply model.Reply) {
	defer func() {
		if recover() != nil {
			reply = failure(errInternal)
		}
	}()
	if err := ctx.Err(); err != nil {
		return failure(err)
	}
	path, query, _ := strings.Cut(req.Path, "?")
	route, id, err := match(req.Method, path)
	if err != nil {
		return failure(err)
	}

	if err := req.NormalizeHeaders(); err != nil {
		return failure(err)
	}
	principal, err := authenticate(ctx, req)
	if err != nil {
		return failure(err)
	}
	call := model.Call{
		Method: route.Method, Path: route.Path, Policy: route.Policy,
		Resource: route.Resource, Operation: route.Operation, ID: id,
		Principal: principal, Input: req.Body,
	}
	permit := allowed(ctx, route.Policy, call)
	if err := ctx.Err(); err != nil {
		return failure(err)
	}
	if !permit {
		return failure(model.ErrForbidden)
	}
	if id != "" {
		normalized, ok := identifier(id)
		if !ok {
			return failure(model.ErrInvalid)
		}
		call.ID = normalized
	}
	if query != "" && route.Operation != "list" {
		return failure(errQuery)
	}
	input, err := route.prepare(&call)
	if err != nil {
		return failure(err)
	}
	if s.repository == nil {
		return failure(errInternal)
	}

	var body any
	err = s.repository.Transaction(ctx, route.Resource, func(rows Rows) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		result, err := route.execute(ctx, call, input, query, rows)
		if err != nil {
			return err
		}
		body = result
		return ctx.Err()
	})
	if err != nil {
		return failure(err)
	}
	return model.Reply{Status: route.Success, Body: body}
}
`;

const goFailure = String.raw`package service

import (
	"context"
	"errors"

	"srijika.local/service/model"
)

var (
	errOperation  = errors.New("unknown operation")
	errQuery      = errors.New("invalid query")
	errPagination = errors.New("invalid pagination")
	errFilter     = errors.New("unknown query field")
	errInternal   = errors.New("internal error")
)

func failure(err error) model.Reply {
	status, message := 500, "Internal error."
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		status, message = 504, "Request cancelled."
	case errors.Is(err, model.ErrInvalid):
		status, message = 400, "Invalid input."
	case errors.Is(err, model.ErrForbidden):
		status, message = 403, "Operation forbidden."
	case errors.Is(err, model.ErrNotFound):
		status, message = 404, "Record not found."
	case errors.Is(err, model.ErrConflict):
		status, message = 409, "Conflict."
	case errors.Is(err, errOperation):
		status, message = 404, "Unknown operation."
	case errors.Is(err, errQuery):
		status, message = 400, "Invalid query parameters."
	case errors.Is(err, errPagination):
		status, message = 400, "Invalid pagination."
	case errors.Is(err, errFilter):
		status, message = 400, "Unknown query field."
	}
	return model.Reply{Status: status, Body: Row{"error": message}}
}
`;

export const goRuntimeFiles: Record<string, string> = {
  'service.go': goService,
  'failure.go': goFailure,
  'store.go': goStore,
  'execute.go': goExecute,
  'query.go': goQuery,
  'input.go': goInput,
  'values.go': goValues,
};
