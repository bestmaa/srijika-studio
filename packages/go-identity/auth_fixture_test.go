package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

type authStatement struct {
	sql  string
	args []any
}

type authTrace struct {
	results       [][]storage.Row
	reads, writes []authStatement
	fault         error
}

func (tx *authTrace) Query(sql string, args ...any) ([]storage.Row, error) {
	tx.reads = append(tx.reads, authStatement{sql, args})
	result := tx.results[0]
	tx.results = tx.results[1:]
	return result, nil
}

func (tx *authTrace) Exec(sql string, args ...any) (int64, error) {
	tx.writes = append(tx.writes, authStatement{sql, args})
	return 1, tx.fault
}
