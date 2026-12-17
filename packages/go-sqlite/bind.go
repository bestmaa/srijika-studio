package sqlite

import (
	"strconv"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (s statement) translate(text string) (statement, error) {
	seen := map[int]bool{}
	bad := false
	s.text = tokens.ReplaceAllStringFunc(text, func(token string) string {
		if len(token) > 1 && token[0] == '$' {
			n, err := strconv.Atoi(token[1:])
			if err != nil || n > len(s.args) {
				bad = true
			}
			seen[n] = true
			return "?" + token[1:]
		}
		if len(token) == 1 || token == "--" || token == "/*" {
			bad = true
		}
		return s.replace(token)
	})
	if bad || len(seen) != len(s.args) {
		return s, storage.ErrInvalid
	}
	return s, nil
}
