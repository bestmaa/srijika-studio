export function owner(name: string) {
  return String.raw`package ${name}

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func owner(tx storage.Transaction, user *identity.User) error {
	if user == nil || !user.Owner || user.ID == "" {
		return storage.ErrDenied
	}
	const lock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))"
	if _, err := tx.Exec(lock); err != nil {
		return err
	}
	const sql = "SELECT id FROM srijika_data.accounts WHERE id=$1 AND active=1 AND owner=1"
	rows, err := tx.Query(sql, storage.UUID(user.ID))
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return storage.ErrDenied
	}
	return nil
}
`;
}
