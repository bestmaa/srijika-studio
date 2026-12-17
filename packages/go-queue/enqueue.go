package queue

import (
	"bytes"
	"context"
	"encoding/json"
	"reflect"
)

// Enqueue retains the initial deadline and attempt budget on an exact replay.
func (s *Store[T]) Enqueue(ctx context.Context, job Job[T]) error {
	data, err := json.Marshal(job.Payload)
	e := entry{ID: job.ID, Payload: data, DeadlineMS: job.DeadlineMS, MaxAttempts: job.MaxAttempts, State: Pending}
	if err != nil || !e.valid() {
		return ErrInvalid
	}
	if value, err := payload[T](data); err != nil || !reflect.DeepEqual(value, job.Payload) {
		return ErrInvalid
	}
	return s.append(ctx, e)
}

func sameJob(existing, requested entry) error {
	if !bytes.Equal(existing.Payload, requested.Payload) {
		return ErrConflict
	}
	return nil
}
