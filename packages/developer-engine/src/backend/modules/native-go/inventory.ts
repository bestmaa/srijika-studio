import { owner } from './owner.js';

export const inventory = {
  'owner.go': owner('inventory'),
  'balance.go': String.raw`package inventory

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Balance(tx storage.Transaction, user *identity.User, sku, location string) (int64, error) {
	if err := owner(tx, user); err != nil {
		return 0, err
	}
	return balance(tx, sku, location)
}
`,
  'movement.go': String.raw`package inventory

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Move records signed base units. Positive amounts receive stock, negative consume it.
func Move(tx storage.Transaction, user *identity.User, ticket, sku, location string, delta int32) error {
	if err := owner(tx, user); err != nil {
		return err
	}
	if delta == 0 || !label(ticket) || !label(sku) || !label(location) {
		return storage.ErrInvalid
	}
	kind := movementKind(delta)
	existing, err := replay(tx, ticket, user.ID, sku, location, kind, delta)
	if err != nil || existing {
		return err
	}
	current, err := balance(tx, sku, location)
	if err != nil {
		return err
	}
	next := current + int64(delta)
	if next < 0 || next > maxStock {
		return storage.ErrCheck
	}
	return insert(tx, ticket, user.ID, sku, location, kind, delta)
}
`,
  'ticket.go': String.raw`package inventory

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func label(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.ValidString(s) && utf8.RuneCountInString(s) <= 128 && strings.IndexFunc(s, unicode.IsControl) < 0
}
func replay(tx storage.Transaction, ticket, actor, sku, location, kind string, delta int32) (bool, error) {
	const sql = "SELECT actor,sku,location,kind,amount FROM srijika_data.stock_moves WHERE ticket=$1"
	rows, err := tx.Query(sql, ticket)
	if err != nil || len(rows) == 0 {
		return false, err
	}
	row := rows[0]
	if row["actor"] != actor || row["sku"] != sku || row["location"] != location || row["kind"] != kind || row["amount"] != delta {
		return false, storage.ErrUnique
	}
	return true, nil
}
`,
  'insert.go': String.raw`package inventory

import (
	"bytes"
	"encoding/json"
	"strings"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func insert(tx storage.Transaction, ticket, actor, sku, location, kind string, delta int32) error {
	amount := int64(delta)
	if amount < 0 {
		amount = -amount
	}
	var details bytes.Buffer
	encoder := json.NewEncoder(&details)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode([]any{kind, actor, sku, location, nil, amount, nil}); err != nil {
		return storage.ErrInvalid
	}
	const sql = "INSERT INTO srijika_data.stock_moves(ticket,actor,sku,location,kind,amount,details,created) " +
		"VALUES($1,$2,$3,$4,$5,$6,$7,$8)"
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	_, err := tx.Exec(sql, ticket, actor, sku, location, kind, delta, strings.TrimSpace(details.String()), now)
	return err
}
`,
  'catalog.go': String.raw`package inventory

import (
	"math"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

const maxStock = math.MaxInt32

func movementKind(delta int32) string {
	if delta < 0 {
		return "consume"
	}
	return "receipt"
}

func known(tx storage.Transaction, sku, location string) error {
	const sql = "SELECT sku FROM srijika_data.stock_items WHERE sku=$1 AND " +
		"EXISTS (SELECT 1 FROM srijika_data.stock_locations WHERE name=$2)"
	rows, err := tx.Query(sql, sku, location)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return storage.ErrMissing
	}
	return nil
}
`,
  'sum.go': String.raw`package inventory

import (
	"strconv"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func balance(tx storage.Transaction, sku, location string) (int64, error) {
	if err := known(tx, sku, location); err != nil {
		return 0, err
	}
	const sql = "SELECT CAST(COALESCE(SUM(CASE WHEN location=$2 THEN amount ELSE -amount END),0) AS TEXT) AS total " +
		"FROM srijika_data.stock_moves WHERE sku=$1 AND (location=$2 OR other=$2)"
	rows, err := tx.Query(sql, sku, location)
	if err != nil {
		return 0, err
	}
	if len(rows) != 1 {
		return 0, storage.ErrDatabase
	}
	text, _ := rows[0]["total"].(string)
	total, err := strconv.ParseInt(text, 10, 64)
	if err != nil {
		return 0, storage.ErrDatabase
	}
	return total, nil
}
`,
};
