package main

import (
	"context"
	"errors"
)

func (s *orders) workflow(ctx context.Context) error {
	clerk := account{id: "cashier", route: true, department: "lunch", totals: true}
	waiter := account{id: "waiter", route: true, department: "lunch"}
	for _, person := range []account{clerk, clerk, waiter} {
		row, err := s.read(ctx, person)
		_, total := row["total"]
		if err != nil || row["status"] != "preparing" || total != person.totals {
			return errors.New("unexpected order projection")
		}
	}
	if s.change(ctx, "cancelled", false) != rolledBack {
		return errors.New("expected rollback")
	}
	if err := s.change(ctx, "ready", true); err != nil {
		return err
	}
	row, err := s.read(ctx, waiter)
	if err != nil || row["status"] != "ready" {
		return errors.New("expected committed status")
	}
	return nil
}
