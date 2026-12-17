package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

type statement struct {
	text, table string
	joined      bool
	args        []any
	flags       map[string]bool
}

func convert(text string, args []any) (statement, error) {
	s := statement{args: make([]any, len(args)), flags: map[string]bool{}}
	sql := statementText(text)
	if !validSQL(sql) {
		return s, storage.ErrInvalid
	}
	for i, v := range args {
		value, err := parameter(v)
		if err != nil {
			return s, err
		}
		s.args[i] = value
	}
	return s.translate(sql)
}
