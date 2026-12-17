package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

const insert = `INSERT INTO "srijika_data"."items" ("name","ready","stock","at") VALUES ($1,$2,$3,$4) RETURNING *`
const firstID = "85c53935-8c8a-4010-9e20-fa65abf53486"

func TestOperations(t *testing.T) {
	db := opened(t, project(t))
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		row := one(t, tx, insert, "tea", false, int32(3), storage.Timestamp("2026-01-01T01:00:00.12345+01:00"))
		if row["ready"] != false || row["stock"] != int32(3) || row["at"] != "2026-01-01T00:00:00.123Z" || row["id"] != firstID {
			t.Fatal(row)
		}
		id := storage.UUID(firstID)
		one(t, tx, "SELECT * FROM srijika_data.items WHERE id=$1 FOR UPDATE", id)
		row = one(t, tx, `UPDATE "srijika_data"."items" SET "ready"=$2,"at"=$3 WHERE "id"=$1 RETURNING *`, id, true, nil)
		if row["ready"] != true || row["at"] != nil {
			t.Fatal(row)
		}
		const list = `SELECT * FROM "srijika_data"."items" WHERE "ready"=$1 ORDER BY "stock" DESC, "id" ASC LIMIT $2 OFFSET $3`
		one(t, tx, list, true, int64(2), int64(0))
		return nil
	}))
}
