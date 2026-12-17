package operations

import "testing"

func TestQueryValidation(t *testing.T) {
	for _, v := range []struct{ key, raw, want string }{
		{"sort", "tenant", "Unknown query field."},
		{"filter.unknown", "x", "Unknown query field."},
		{"filter.note", "x", "Unsupported query field."},
		{"filter.paid", "1", "Invalid value for paid."},
		{"filter.amount", "+1", "Invalid value for amount."},
		{"filter.amount", "2147483648", "Invalid value for amount."},
		{"limit", "0", "Invalid pagination."}, {"limit", "101", "Invalid pagination."},
		{"offset", "-1", "Invalid pagination."}, {"offset", "9007199254740992", "Invalid pagination."},
	} {
		call := sampleCall("list")
		call.Query.Set(v.key, v.raw)
		if _, err := buildPlan(call, Scope{}); err != problem(400, v.want) {
			t.Errorf("unexpected error for %s %s: %v", v.key, v.raw, err)
		}
	}
}
