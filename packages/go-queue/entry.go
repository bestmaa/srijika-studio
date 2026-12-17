package queue

import "encoding/json"

type State string

const (
	Pending   State = "pending"
	Leased    State = "leased"
	Done      State = "done"
	Exhausted State = "exhausted"
	Expired   State = "expired"
)

type entry struct {
	ID          string
	Payload     json.RawMessage
	DeadlineMS  int64
	MaxAttempts int
	ReadyMS     int64
	Attempts    int
	Token       string
	UntilMS     int64
	State       State
}
