package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func setupNeeded(tx storage.Transaction) (bool, error) {
	rows, err := tx.Query("SELECT id FROM srijika_data.accounts LIMIT 1")
	return len(rows) == 0, err
}

func (l *Local) status(tx storage.Transaction) (Outcome, error) {
	setup, err := setupNeeded(tx)
	if err != nil {
		return Outcome{}, err
	}
	if setup {
		if err := l.ensure(); err != nil {
			return Outcome{}, err
		}
	}
	return data(storage.Row{"setup": setup}), nil
}

func configured() error { return problem(409, "Owner already configured.") }
