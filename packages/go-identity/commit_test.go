package identity

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type failCommit struct{ completed bool }

func (f *failCommit) Close() {}
func (f *failCommit) Transaction(ctx context.Context, run func(storage.Transaction) error) error {
	trace := &authTrace{results: [][]storage.Row{nil, {{"id": "test", "owner": true, "username": "owner"}}}}
	if err := run(trace); err != nil {
		return err
	}
	f.completed = true
	return storage.ErrDatabase
}
