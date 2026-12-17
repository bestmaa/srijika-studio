package operations

import (
	"regexp"
	"time"
)

var instantPattern = regexp.MustCompile("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$")

func validInstant(value string) bool {
	t, err := time.Parse(time.RFC3339Nano, value)
	year := t.UTC().Year()
	return err == nil && instantPattern.MatchString(value) && year >= 0 && year <= 9999
}
