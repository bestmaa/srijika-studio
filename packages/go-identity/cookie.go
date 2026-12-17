package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"regexp"
	"strings"
)

var sessionPattern = regexp.MustCompile("^[a-f0-9]{64}$")

func token(req operations.Request) string {
	found := ""
	for _, pair := range strings.Split(req.Headers["cookie"], ";") {
		value, ok := strings.CutPrefix(strings.TrimLeft(pair, " \t"), "sj_session=")
		if !ok {
			continue
		}
		if found != "" || !sessionPattern.MatchString(value) {
			return ""
		}
		found = value
	}
	return found
}
