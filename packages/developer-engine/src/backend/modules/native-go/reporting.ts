import { owner } from './owner.js';

export const reporting = {
  'owner.go': owner('reporting'),
  'total.go': String.raw`package reporting

import (
	"strconv"

	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Total(tx storage.Transaction, user *identity.User, department, currency string) (int64, error) {
	if err := owner(tx, user); err != nil {
		return 0, err
	}
	if !valid(department, currency) {
		return 0, storage.ErrInvalid
	}
	const sql = "SELECT CAST(COALESCE(SUM(amount),0) AS TEXT) AS total FROM srijika_data.sales WHERE department=$1 AND currency=$2"
	rows, err := tx.Query(sql, department, currency)
	if err != nil {
		return 0, err
	}
	if len(rows) == 1 {
		value, _ := rows[0]["total"].(string)
		if total, parseErr := strconv.ParseInt(value, 10, 64); parseErr == nil {
			return total, nil
		}
	}
	return 0, storage.ErrDatabase
}
`,
  'post.go': String.raw`package reporting

import (
	"time"

	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type Sale struct {
	Ticket, Department, Currency, Category string
	Amount                                 int32
	Occurred                               time.Time
}

func Post(tx storage.Transaction, user *identity.User, s Sale) error {
	if err := owner(tx, user); err != nil {
		return err
	}
	if !s.valid() {
		return storage.ErrInvalid
	}
	const sql = "INSERT INTO srijika_data.sales(ticket,department,currency,category,amount,occurred) VALUES($1,$2,$3,$4,$5,$6)"
	_, err := tx.Exec(sql, s.Ticket, s.Department, s.Currency, s.Category, s.Amount, s.Occurred.UTC().Format("2006-01-02T15:04:05.000Z"))
	return err
}
`,
  'validate.go': String.raw`package reporting

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var currencyCode = regexp.MustCompile("^[A-Z]{3}$")
var category = regexp.MustCompile("^[\\p{L}\\p{N}][\\p{L}\\p{N} _-]*$")

func label(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.ValidString(s) && utf8.RuneCountInString(s) <= 128 && strings.IndexFunc(s, unicode.IsControl) < 0
}

func valid(department, code string) bool {
	return label(department) && currencyCode.MatchString(code)
}

func (s Sale) valid() bool {
	year := s.Occurred.UTC().Year()
	return valid(s.Department, s.Currency) && label(s.Ticket) && label(s.Category) && category.MatchString(s.Category) &&
		!s.Occurred.IsZero() && year >= 0 && year <= 9999
}
`,
};
