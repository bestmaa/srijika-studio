package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func matrix(t *testing.T, tx storage.Transaction) {
	const query = "SELECT d.name AS department,r.name AS role,p.code AS permission " +
		"FROM srijika_data.memberships m JOIN srijika_data.departments d ON m.department=d.id " +
		"JOIN srijika_data.roles r ON m.role=r.id JOIN srijika_data.permissions p ON p.role=r.id " +
		"JOIN srijika_data.accounts a ON a.id=m.account " +
		"WHERE a.id=$1 AND a.active=1 ORDER BY d.name,r.name,p.code"
	row := one(t, tx, query, storage.UUID(firstID))
	if row["department"] != "global" || row["role"] != "reader" || row["permission"] != "admin.access" {
		t.Fatal(row)
	}
	const flags = "SELECT a.owner=1 AS owner FROM srijika_data.memberships m JOIN srijika_data.accounts a ON a.id=m.account"
	if one(t, tx, flags)["owner"] != true {
		t.Fatal("joined owner flag missing")
	}
}
