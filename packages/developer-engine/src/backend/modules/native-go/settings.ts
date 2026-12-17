import { owner } from './owner.js';

export const settings = {
  'owner.go': owner('settings'),
  'settings.go': String.raw`package settings

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Read(tx storage.Transaction, user *identity.User) (map[string]string, error) {
	if err := owner(tx, user); err != nil {
		return nil, err
	}
	values := map[string]string{
		"name": "My restaurant", "logo": "", "palette": "#154f43",
		"font": "system-ui", "theme": "light", "navigation": "sidebar",
	}
	rows, err := tx.Query("SELECT name,value FROM srijika_data.settings LIMIT 7")
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		key, _ := row["name"].(string)
		value, ok := row["value"].(string)
		if !ok || !valid(key, value) {
			return nil, storage.ErrInvalid
		}
		values[key] = value
	}
	return values, nil
}
`,
  'save.go': String.raw`package settings

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Save(tx storage.Transaction, user *identity.User, name, value string) error {
	if err := owner(tx, user); err != nil {
		return err
	}
	if !valid(name, value) {
		return storage.ErrInvalid
	}
	const sql = "INSERT INTO srijika_data.settings(name,value) VALUES($1,$2) " +
		"ON CONFLICT(name) DO UPDATE SET value=excluded.value"
	_, err := tx.Exec(sql, name, value)
	return err
}
`,
  'validate.go': String.raw`package settings

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var color = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func valid(key, value string) bool {
	if !utf8.ValidString(value) || strings.IndexFunc(value, unicode.IsControl) >= 0 {
		return false
	}
	switch key {
	case "name":
		return strings.TrimSpace(value) != "" && utf8.RuneCountInString(value) <= 80
	case "palette":
		return color.MatchString(value)
	case "logo":
		return logo(value)
	case "font":
		return value == "system-ui" || value == "serif" || value == "monospace"
	case "theme":
		return value == "light" || value == "dark" || value == "system"
	case "navigation":
		return value == "sidebar" || value == "compact" || value == "top"
	}
	return false
}
`,
  'logo.go': String.raw`package settings

import (
	"net/url"
	"regexp"
	"strings"
)

var prefix = regexp.MustCompile("(?i)^(https://|/)[a-z0-9]")

func logo(value string) bool {
	if value == "" {
		return true
	}
	if len(value) > 1024 || !prefix.MatchString(value) || strings.Contains(value, "\\") {
		return false
	}
	u, err := url.Parse(value)
	if err != nil || u.User != nil {
		return false
	}
	return u.Scheme == "" || (u.Scheme == "https" && u.Hostname() != "")
}
`,
};
