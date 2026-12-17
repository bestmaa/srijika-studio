package operations

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (p *queryPlan) list(tx storage.Transaction) (any, error) {
	sql := "SELECT * FROM " + p.table + p.condition + " ORDER BY " + p.sort
	sql += " LIMIT " + p.bind(p.limit+1) + " OFFSET " + p.bind(p.offset)
	rows, err := tx.Query(sql, p.args...)
	if err != nil {
		return nil, err
	}
	data := make([]storage.Row, 0, p.limit)
	for _, row := range rows {
		if int64(len(data)) == p.limit {
			break
		}
		data = append(data, project(row, p.call.Fields, p.scope))
	}
	page := storage.Row{"limit": p.limit, "offset": p.offset, "hasMore": len(rows) > len(data)}
	return storage.Row{"data": data, "page": page}, nil
}
