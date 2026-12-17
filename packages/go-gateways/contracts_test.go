package gateways

import (
	"strings"
	"testing"
)

func TestContractValidation(t *testing.T) {
	source := string(spec("http", 5000))
	bindings := map[string]Binding{"shipping": {URL: "https://example.invalid"}}
	for _, pair := range [][2]string{
		{`"version":1`, `"version":2`}, {`"version":1`, `"version":1,"version":1`},
		{"grams", "constructor"}, {"integer", "floating"}, {"shipping", "bad key"},
		{"orders.quote", "orders.create"}, {"orders.quote", "orders."},
		{"5000", "0"}, {"5000", "30001"}, {"5000", "true"},
		{"5000", `1,"concurrency":17`}, {"5000", `1,"unexpected":42`},
	} {
		doc := strings.Replace(source, pair[0], pair[1], 1)
		if _, err := New("", []byte(doc), bindings); err == nil {
			t.Error(pair)
		}
	}
	if _, err := New("", nil, nil); err == nil {
		t.Fatal("missing contract")
	}
	client(t, "", spec("http", 30000), bindings["shipping"])
}
