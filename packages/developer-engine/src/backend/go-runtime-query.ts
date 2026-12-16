export const goQuery = String.raw`package service

import (
	"cmp"
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"srijika.local/service/model"
)

type selection struct {
	limit, offset uint64
	order         string
	descending    bool
	filters       Row
}

func (field Field) filterValue(raw string) (any, error) {
	switch field.Kind {
	case "integer":
		n, err := strconv.ParseInt(raw, 10, 32)
		if err != nil || strings.HasPrefix(raw, "+") {
			return nil, model.ErrInvalid
		}
		return int32(n), nil
	case "boolean":
		if raw != "true" && raw != "false" {
			return nil, model.ErrInvalid
		}
		return raw == "true", nil
	default:
		value, ok := field.normalize(raw)
		if !ok {
			return nil, model.ErrInvalid
		}
		return value, nil
	}
}

func (route Route) parseQuery(raw string) (selection, error) {
	q := selection{limit: 25, order: "id", filters: Row{}}
	seen := map[string]bool{}
	for raw != "" {
		var part string
		part, raw, _ = strings.Cut(raw, "&")
		if part == "" {
			continue
		}
		k, v, _ := strings.Cut(part, "=")
		key, keyErr := url.QueryUnescape(k)
		value, valueErr := url.QueryUnescape(v)
		if keyErr != nil || valueErr != nil || !utf8.ValidString(value) || seen[key] {
			return q, errQuery
		}
		seen[key] = true
		switch key {
		case "limit", "offset":
			n, err := strconv.ParseUint(value, 10, 64)
			if err != nil || n > 9007199254740991 {
				return q, errPagination
			}
			if key == "limit" {
				if n == 0 || n > 100 {
					return q, errPagination
				}
				q.limit = n
			} else {
				q.offset = n
			}
		case "sort":
			q.order, q.descending = strings.CutPrefix(value, "-")
			field, ok := route.Fields[q.order]
			if !ok || field.Private || !field.Sort {
				return q, errQuery
			}
		default:
			name, filter := strings.CutPrefix(key, "filter.")
			if !filter {
				return q, errQuery
			}
			field, ok := route.Fields[name]
			if !ok || field.Private || !field.Filter {
				return q, errFilter
			}
			expected, err := field.filterValue(value)
			if err != nil {
				return q, err
			}
			q.filters[name] = expected
		}
	}
	return q, nil
}

func (q selection) matches(row Row) bool {
	for name, expected := range q.filters {
		if row[name] != expected {
			return false
		}
	}
	return true
}

func (route Route) list(ctx context.Context, query string, rows Rows) (Row, error) {
	q, err := route.parseQuery(query)
	if err != nil {
		return nil, err
	}
	matched := make([]Row, 0)
	for id, stored := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		row, err := route.checked(id, stored)
		if err != nil {
			return nil, err
		}
		if q.matches(row) {
			matched = append(matched, row)
		}
	}
	slices.SortFunc(matched, q.compare)
	total := uint64(len(matched))
	start := min(q.offset, total)
	end := min(start+q.limit, total)
	data := make([]Row, 0, end-start)
	for _, row := range matched[start:end] {
		data = append(data, route.project(row))
	}
	page := Row{"limit": q.limit, "offset": q.offset, "hasMore": end < total}
	return Row{"data": data, "page": page}, nil
}

// Match ascending PostgreSQL null placement. Use the UUID as a stable tie breaker.
func (q selection) compare(a, b Row) int {
	order := compare(a[q.order], b[q.order])
	if order == 0 {
		return cmp.Compare(a["id"].(string), b["id"].(string))
	}
	if q.descending {
		return -order
	}
	return order
}

func compare(a, b any) int {
	switch {
	case a == b:
		return 0
	case a == nil:
		return 1
	case b == nil:
		return -1
	}
	switch v := a.(type) {
	case int32:
		return cmp.Compare(v, b.(int32))
	case string:
		return cmp.Compare(v, b.(string))
	case bool:
		if v {
			return 1
		}
		return -1
	}
	return 0
}
`;
