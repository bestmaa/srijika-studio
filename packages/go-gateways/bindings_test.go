package gateways

import (
	"strings"
	"testing"
)

func TestBindingValidation(t *testing.T) {
	doc := spec("http", 1000)
	const url = "https://example.invalid"
	for _, b := range []Binding{
		{}, {URL: "ftp://example.invalid"}, {URL: "https://secret@example.invalid"},
		{URL: url, Executables: map[string]string{}},
		{URL: url, Headers: map[string]string{"Host": "secret"}},
		{URL: url, Headers: map[string]string{"X-Route": "\r\nsecret"}},
		{URL: url, Headers: map[string]string{"X-Route": "a", "x-route": "b"}},
	} {
		_, err := New("", doc, map[string]Binding{"shipping": b})
		if err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatal(err)
		}
	}
	if _, err := New("", doc, nil); err == nil {
		t.Fatal("unbound")
	}
	if _, err := New("", doc, map[string]Binding{"other": {URL: url}}); err == nil {
		t.Fatal("extra")
	}
}
