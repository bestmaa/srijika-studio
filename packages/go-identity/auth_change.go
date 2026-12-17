package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (a *account) changePassword(tx storage.Transaction, body storage.Row) error {
	verifier, err := newVerifier(body)
	if err != nil {
		return err
	}
	const sql = "UPDATE srijika_data.accounts SET verifier=$2 WHERE id=$1"
	count, err := tx.Exec(sql, storage.UUID(a.user.ID), verifier)
	if err != nil {
		return err
	}
	if count != 1 {
		return internal()
	}
	a.verifier = verifier
	return revoke(tx, a.user.ID)
}

func (a *account) issueRecovery(tx storage.Transaction) (string, error) {
	key := random(32)
	const sql = "INSERT INTO srijika_data.recoverykeys(account,digest) VALUES($1,$2) " +
		"ON CONFLICT(account) DO UPDATE SET digest=EXCLUDED.digest"
	_, err := tx.Exec(sql, storage.UUID(a.user.ID), digest(key+":"+a.verifier))
	if err != nil {
		return "", err
	}
	return key, nil
}
