package main

import (
	"strings"
	"testing"
)

var testChecksum = strings.Repeat("a", 64)

func TestHistoryFormat(t *testing.T) {
	digest := testChecksum
	first := "[\"000001\",\"" + digest + "\"]"
	raw := "[" + first + "]"
	actual, err := parseHistory([]byte(raw))
	if err != nil || len(actual) != 1 || actual[0].ID != "000001" || actual[0].Checksum != digest {
		t.Fatal("expected reviewed migration")
	}
	for _, bad := range []string{"", "[]", "null", "[[]]", raw + "x", strings.ToUpper(raw),
		"[" + first + "," + first + "]", strings.Replace(raw, "000001", "000002", 1),
		strings.Replace(raw, digest, "1", 1), strings.Replace(raw, "]", ",null]", 1),
		raw + strings.Repeat(" ", maxPin)} {
		if _, err := parseHistory([]byte(bad)); err != historyError {
			t.Fatal("expected rejection")
		}
	}
}
