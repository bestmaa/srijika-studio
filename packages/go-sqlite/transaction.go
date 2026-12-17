package sqlite

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (d *database) Transaction(parent context.Context, action func(storage.Transaction) error) error {
	if action == nil {
		return storage.ErrInvalid
	}
	if err := d.admit(parent); err != nil {
		return err
	}
	defer d.finish()
	ctx, cancel := context.WithTimeout(parent, d.settings.Timeout)
	defer cancel()
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return outcome(ctx, err)
	}
	defer tx.Rollback()
	s := &scope{ctx: ctx, tx: tx, fields: d.fields}
	if err := s.run(action); err != nil {
		return err
	}
	return classify(tx.Commit())
}
