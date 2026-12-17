import { owner } from './owner.js';

export const notifications = {
  'owner.go': owner('notifications'),
  'delivery.go': String.raw`package notifications

import "context"

// Delivery must deduplicate successful effects by the stable notice ID.
type Delivery interface {
	Send(ctx context.Context, recipient, message, idempotencyKey string) error
}
`,
  'next.go': String.raw`package notifications

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func next(ctx context.Context, tx storage.Transaction, sender Delivery, id string) (string, error) {
	n, err := pending(tx, id)
	if err != nil || n.id == "" {
		return "idle", err
	}
	deliverable, err := enabled(tx, n.recipient)
	if err != nil {
		return "", err
	}
	state := "skipped"
	if deliverable {
		state, n.attempts = send(ctx, sender, n.recipient, n.message, n.id, n.attempts)
	}
	const update = "UPDATE srijika_data.notifications SET delivery=$1,attempts=$2 WHERE id=$3"
	_, err = tx.Exec(update, state, n.attempts, storage.UUID(n.id))
	return state, err
}
`,
  'recipient.go': String.raw`package notifications

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func enabled(tx storage.Transaction, recipient string) (bool, error) {
	const sql = "SELECT id FROM srijika_data.accounts WHERE id=$1 AND active=1 " +
		"AND NOT EXISTS (SELECT 1 FROM srijika_data.subscriptions WHERE account=$1 AND enabled=0)"
	rows, err := tx.Query(sql, storage.UUID(recipient))
	return len(rows) == 1, err
}

func send(ctx context.Context, sender Delivery, recipient, message, id string, attempts int32) (string, int32) {
	if sender.Send(ctx, recipient, message, id) == nil {
		return "sent", attempts
	}
	attempts++
	if attempts >= 3 {
		return "failed", attempts
	}
	return "queued", attempts
}
`,
  'enqueue.go': String.raw`package notifications

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Enqueue records a notice alongside the business change. An opted-out recipient returns no ID.
func Enqueue(tx storage.Transaction, user *identity.User, recipient, event, message string) (string, error) {
	if err := owner(tx, user); err != nil {
		return "", err
	}
	if !text(event, 128) || !text(message, 512) {
		return "", storage.ErrInvalid
	}
	key := dedup(recipient, event)
	id, err := existing(tx, key, message)
	if err != nil || id != "" {
		return id, err
	}
	if ok, err := enabled(tx, recipient); err != nil || !ok {
		return "", err
	}
	return insert(tx, key, recipient, message)
}
`,
  'dedup.go': String.raw`package notifications

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"
)

func text(value string, limit int) bool {
	return strings.TrimSpace(value) != "" && utf8.ValidString(value) && utf8.RuneCountInString(value) <= limit &&
		strings.IndexFunc(value, unicode.IsControl) < 0 && !strings.ContainsAny(value, "\u2028\u2029")
}

func dedup(recipient, event string) string {
	var data bytes.Buffer
	encoder := json.NewEncoder(&data)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode([]string{strings.ToLower(recipient), event})
	return strings.TrimSpace(data.String())
}
`,
  'existing.go': String.raw`package notifications

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func existing(tx storage.Transaction, key, message string) (string, error) {
	rows, err := tx.Query("SELECT id,message FROM srijika_data.notifications WHERE dedup=$1", key)
	if err != nil || len(rows) == 0 {
		return "", err
	}
	if rows[0]["message"] != message {
		return "", storage.ErrUnique
	}
	return noticeID(rows)
}

func noticeID(rows []storage.Row) (string, error) {
	if len(rows) == 1 {
		if id, ok := rows[0]["id"].(string); ok && id != "" {
			return id, nil
		}
	}
	return "", storage.ErrDatabase
}
`,
  'pending.go': String.raw`package notifications

import "github.com/bestmaa/srijika-studio/packages/go-storage"

type notice struct {
	id, recipient, message string
	attempts               int32
}

func pending(tx storage.Transaction, id string) (notice, error) {
	const sql = "SELECT id,recipient,message,attempts FROM srijika_data.notifications WHERE id=$1 AND delivery='queued' FOR UPDATE"
	rows, err := tx.Query(sql, storage.UUID(id))
	if err != nil || len(rows) == 0 {
		return notice{}, err
	}
	row := rows[0]
	message, _ := row["message"].(string)
	recipient, _ := row["recipient"].(string)
	key, _ := row["id"].(string)
	attempts, ok := row["attempts"].(int32)
	if key == "" || recipient == "" || message == "" || !ok || attempts < 0 || attempts >= 3 {
		return notice{}, storage.ErrDatabase
	}
	return notice{key, recipient, message, attempts}, nil
}
`,
  'insert.go': String.raw`package notifications

import (
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func insert(tx storage.Transaction, key, recipient, message string) (string, error) {
	const sql = "INSERT INTO srijika_data.notifications(dedup,recipient,message,created,seen,delivery,attempts) " +
		"VALUES($1,$2,$3,$4,0,'queued',0) RETURNING id"
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	rows, err := tx.Query(sql, key, storage.UUID(recipient), message, now)
	if err != nil {
		return "", err
	}
	return noticeID(rows)
}
`,
  'dispatch.go': String.raw`package notifications

import (
	"context"

	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Deliver runs in a fresh transaction after the producing transaction commits.
func Deliver(ctx context.Context, db storage.Database, user *identity.User, sender Delivery, id string) (string, error) {
	if db == nil || sender == nil {
		return "", storage.ErrInvalid
	}
	var state string
	err := db.Transaction(ctx, func(tx storage.Transaction) error {
		if err := owner(tx, user); err != nil {
			return err
		}
		var err error
		state, err = next(ctx, tx, sender, id)
		return err
	})
	if err != nil {
		return "", err
	}
	return state, nil
}
`,
};
