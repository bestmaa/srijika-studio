package operations

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (p *queryPlan) write(tx storage.Transaction) (storage.Row, error) {
	input, err := p.values()
	if err != nil {
		return nil, err
	}
	sql := p.statement(input) + " RETURNING *"
	rows, err := tx.Query(sql, p.args...)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, Internal()
	}
	return rows[0], nil
}
