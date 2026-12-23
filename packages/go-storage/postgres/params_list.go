package postgres

import (
	"strings"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func validText(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

func params(args []any) ([]any, error) {
	result := make([]any, len(args))
	for i, arg := range args {
		value, err := parameter(arg)
		if err != nil {
			return nil, err
		}
		result[i] = value
	}
	return result, nil
}

func parameter(arg any) (any, error) {
	if v, ok := arg.(storage.Array); ok {
		return bindArray(v)
	}
	return scalarParam(arg)
}
