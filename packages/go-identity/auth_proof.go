package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (l *Local) verifySetup(tx storage.Transaction, body storage.Row) error {
	setup, err := setupNeeded(tx)
	if err != nil {
		return err
	}
	if !setup {
		return configured()
	}
	proof, err := text(body, "setup", 512)
	if err != nil {
		return err
	}
	return l.verify(proof)
}
