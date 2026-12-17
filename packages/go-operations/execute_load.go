package operations

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (p *queryPlan) load(tx storage.Transaction) (storage.Row, error) {
	if p.call.ID == "" {
		return nil, problem(400, "A record identifier is required.")
	}
	sql := "SELECT * FROM " + p.table + p.condition
	if p.call.Operation != "read" {
		sql += " FOR UPDATE"
	}
	rows, err := tx.Query(sql, p.args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, problem(404, "Record not found.")
	}
	if len(rows) != 1 {
		return nil, Internal()
	}
	return rows[0], nil
}
