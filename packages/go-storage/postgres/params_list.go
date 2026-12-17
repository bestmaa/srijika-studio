package postgres

import (
	"strings"
	"unicode/utf8"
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
