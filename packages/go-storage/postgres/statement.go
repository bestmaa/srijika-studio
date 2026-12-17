package postgres

import (
	"strings"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func statement(sql string) bool {
	fields := strings.Fields(sql)
	if len(fields) == 0 || !validText(sql) {
		return false
	}
	switch strings.ToUpper(fields[0]) {
	case "SELECT", "INSERT", "UPDATE", "DELETE", "WITH":
		return true
	}
	return false
}

func (s *scope) Query(sql string, args ...any) ([]storage.Row, error) {
	rows, _, err := s.statement(sql, args, true)
	return rows, err
}

func (s *scope) Exec(sql string, args ...any) (int64, error) {
	_, count, err := s.statement(sql, args, false)
	return count, err
}
