package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (a *account) changeFlag(tx storage.Transaction, key string, body storage.Row) error {
	flag, ok := body[key].(bool)
	if !ok {
		return problem(400, "Invalid request.")
	}
	if !flag && a.active && a.user.Owner {
		if err := keepOwner(tx, a.user.ID); err != nil {
			return err
		}
	}
	switch key {
	case "active":
		a.active = flag
	case "owner":
		a.user.Owner = flag
	default:
		return internal()
	}
	sql := "UPDATE srijika_data.accounts SET owner=$2,active=$3 WHERE id=$1"
	_, err := tx.Exec(sql, storage.UUID(a.user.ID), bit(a.user.Owner), bit(a.active))
	if err != nil {
		return err
	}
	return revoke(tx, a.user.ID)
}
