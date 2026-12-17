package operations

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

type queryTrace struct {
	sql  []string
	args [][]any
	rows []storage.Row
}

func withRow() *queryTrace {
	return &queryTrace{rows: []storage.Row{{"id": sampleID, "tenant": "A", "note": nil, "extra": 1}}}
}

func (tx *queryTrace) Query(sql string, args ...any) ([]storage.Row, error) {
	tx.sql = append(tx.sql, sql)
	tx.args = append(tx.args, args)
	return tx.rows, nil
}

func (tx *queryTrace) Exec(sql string, args ...any) (int64, error) {
	_, err := tx.Query(sql, args...)
	return 1, err
}
