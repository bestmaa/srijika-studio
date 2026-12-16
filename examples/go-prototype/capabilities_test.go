package main

import "testing"

func TestBoundaries(t *testing.T) {
	if _, err := newAPI([]byte("{}")); err != unsupported {
		t.Fatal("Invalid model accepted")
	}
	scalars := map[string]string{"text": "string"}
	for _, f := range []field{
		{Type: "text", Private: true, Writable: true},
		{Type: "text", Primary: true},
		{Type: "text", Required: true},
		{Type: "text", Unique: true},
		{Type: "text", References: "other.id"},
		{Type: "text", Required: true, Private: true},
		{Type: "unsupported"},
	} {
		if supported("example", f, scalars) {
			t.Errorf("Unsupported field accepted: %+v", f)
		}
	}
	if !supported("example", field{Type: "text", Required: true, Writable: true}, scalars) {
		t.Fatal("Expected writable field")
	}
}
