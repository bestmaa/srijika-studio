package operations

import "testing"

func TestActionInput(t *testing.T) {
	call := sampleCall("cancel")
	for body, want := range map[string]string{
		"": "Required field: grams", "null": "Required field: grams", "[]": "Expected a JSON object.",
		`{"extra":1}`:          "Unknown field.",
		`{"grams":1.5}`:        "Invalid value for grams.",
		`{"grams":null}`:       "Invalid value for grams.",
		`{"grams":2147483648}`: "Invalid value for grams.",
		`{"grams":"5"}`:        "Invalid value for grams.",
	} {
		call.Input = []byte(body)
		if _, err := checkedAction(call); err != problem(400, want) {
			t.Fatalf("unexpected validation error: %v", err)
		}
	}
	call.InputFields = nil
	call.Input = []byte(`{"extra":9007199254740993}`)
	if body, err := checkedAction(call); err != nil || string(body) != string(call.Input) {
		t.Fatal("untyped action changed JSON values")
	}
}
