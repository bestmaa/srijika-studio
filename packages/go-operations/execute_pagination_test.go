package operations

import "testing"

func TestReadableAndPagination(t *testing.T) {
	call := sampleCall("list")
	call.Query.Set("offset", "9007199254740991")
	call.Query.Set("sort", "amount")
	plan, err := buildPlan(call, Scope{})
	if err != nil || plan.offset != 9007199254740991 || plan.limit != 25 {
		t.Fatal("incorrect pagination bounds")
	}
	if _, err := buildPlan(call, Scope{Readable: []string{}}); err != problem(400, "Unknown query field.") {
		t.Fatal("unreadable field accepted")
	}
	call.Query.Add("sort", "amount")
	if _, err := buildPlan(call, Scope{}); err != problem(400, "Invalid query parameters.") {
		t.Fatal("duplicate sort accepted")
	}
	call.Operation = "read"
	call.Query.Del("sort")
	if _, err := buildPlan(call, Scope{}); err != problem(400, "Invalid query parameters.") {
		t.Fatal("read accepted pagination")
	}
}
