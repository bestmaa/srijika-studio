package queue

import (
	"context"
	"crypto/rand"
	"slices"
)

func (s *Store[T]) lease(ctx context.Context, i int, now int64) (Lease[T], error) {
	rows := slices.Clone(s.rows)
	e := &rows[i]
	e.State = Leased
	e.Attempts++
	e.Token = rand.Text()
	e.UntilMS = min(e.DeadlineMS, now+s.config.LeaseMS)
	data, err := payload[T](e.Payload)
	if err != nil {
		return Lease[T]{}, err
	}
	if err = s.commit(ctx, rows); err != nil {
		return Lease[T]{}, err
	}
	job := Job[T]{e.ID, data, e.DeadlineMS, e.MaxAttempts}
	return Lease[T]{job, e.Token, e.Attempts, e.UntilMS}, nil
}
