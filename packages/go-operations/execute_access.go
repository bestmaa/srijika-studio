package operations

import (
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
	"slices"
)

func readable(key string, field Field, scope Scope) bool {
	return !field.Private && (scope.Readable == nil || slices.Contains(scope.Readable, key))
}

func writable(key string, field Field, scope Scope) bool {
	return field.Writable && !field.Private && !field.Primary && (scope.Writable == nil || slices.Contains(scope.Writable, key))
}

func project(row storage.Row, fields map[string]Field, scope Scope) storage.Row {
	result := make(storage.Row)
	for key, value := range row {
		if field, ok := fields[key]; ok && readable(key, field, scope) {
			result[key] = value
		}
	}
	return result
}
