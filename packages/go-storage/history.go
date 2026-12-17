package storage

import "context"

type Migration struct{ ID, Checksum string }

// VerifyHistory compares reviewed checksums in order. It never applies migrations.
func VerifyHistory(ctx context.Context, db Database, expected []Migration) error {
	return db.Transaction(ctx, func(tx Transaction) error {
		rows, err := tx.Query("SELECT id, checksum FROM srijika_meta.migrations ORDER BY id")
		if err != nil {
			return err
		}
		if len(rows) != len(expected) {
			return ErrDrift
		}
		for i, row := range rows {
			if row["id"] != expected[i].ID || row["checksum"] != expected[i].Checksum {
				return ErrDrift
			}
		}
		return nil
	})
}
