package main

import (
	"strings"
	"testing"
)

func TestInvalidAdminSettings(t *testing.T) {
	for _, mount := range []string{"", "/", "/desk/", "desk", "/api", "/readyz", "/readyz/other", "/api/side", "/UPPER", "/desk/../team",
		"/a//b", "/a%2Fb", "/" + strings.Repeat("x", 160)} {
		raw := strings.Replace(assetMetadata, "/shop/desk", mount, 1)
		if _, err := adminMount([]byte(raw)); err == nil {
			t.Fatal(mount)
		}
	}
	for _, brand := range []string{"", "  ", "\u00a0\ufeff", "a\\tb", strings.Repeat("प", 121)} {
		raw := strings.Replace(assetMetadata, "Srijika Studio", brand, 1)
		if _, err := adminMount([]byte(raw)); err == nil {
			t.Fatal(brand)
		}
	}
	for _, raw := range []string{`{}`, `[]`, assetMetadata + "{}", strings.Replace(assetMetadata, "1", "2", 1),
		`{"version":1,"mount":"/x","brand":"a","brand":"b"}`, `{"version":1,"mount":"/x","brand":"a","secret":true}`} {
		if _, err := adminMount([]byte(raw)); err == nil {
			t.Fatal(raw)
		}
	}
}
