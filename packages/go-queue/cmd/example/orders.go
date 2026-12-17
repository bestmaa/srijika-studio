package main

import (
	"errors"
	"time"
)

type notice struct{ Order, Recipient, Status string }
type event struct {
	ID         string
	Payload    notice
	DeadlineMS int64
}
type orders struct {
	status  string
	pending *event
}

var rollback = errors.New("order update rolled back")

// Model a single transaction that commits the order and outbox row together.
func (db *orders) ready(commit bool) error {
	data := notice{"42", "sam", "ready"}
	row := event{"order:42:ready:sam", data, time.Now().Add(time.Hour).UnixMilli()}
	if !commit {
		return rollback
	}
	*db = orders{status: data.Status, pending: &row}
	return nil
}
