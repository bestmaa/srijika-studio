package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (a *Access) load(tx storage.Transaction) error {
	const sql = "SELECT DISTINCT p.code FROM srijika_data.memberships m " +
		"JOIN srijika_data.departments d ON d.id=m.department AND d.name='global' " +
		"JOIN srijika_data.roles r ON r.id=m.role JOIN srijika_data.permissions p ON p.role=r.id " +
		"JOIN srijika_data.accounts a ON a.id=m.account WHERE a.id=$1 AND a.active=1 ORDER BY p.code"
	rows, err := tx.Query(sql, storage.UUID(a.ID))
	if err != nil {
		return err
	}
	a.grants = make(map[string]bool)
	for _, row := range rows {
		code, ok := row["code"].(string)
		if !ok {
			return internal()
		}
		a.grants[code] = true
	}
	return nil
}
