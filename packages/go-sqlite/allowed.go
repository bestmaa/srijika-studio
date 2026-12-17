package sqlite

import (
	"strings"
	"unicode/utf8"
)

func validSQL(text string) bool {
	return utf8.ValidString(text) && !strings.ContainsRune(text, 0) && leading.MatchString(text)
}

func statementText(text string) string {
	sql := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(text), ";"))
	if sql == moduleLock {
		return "SELECT 1"
	}
	return sql
}
