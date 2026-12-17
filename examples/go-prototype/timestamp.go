package main

import (
	"regexp"
	"time"
)

var instant = regexp.MustCompile("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$")

func timestamp(v string) (string, bool) {
	t, err := time.Parse(time.RFC3339Nano, v)
	if err == nil && instant.MatchString(v) && t.UTC().Year() >= 0 && t.UTC().Year() <= 9999 {
		return t.UTC().Format("2006-01-02T15:04:05.000Z"), true
	}
	return "", false
}
