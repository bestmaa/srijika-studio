package operations

import "testing"

func TestWriteScope(t *testing.T) {
	for _, op := range []string{"update", "create"} {
		call, scope := sampleCall(op), tenantScope()
		scope.Filter["amount"] = 1
		call.Input = []byte(`{"amount":2}`)
		if _, err := execute(t.Context(), withRow(), call, scope, nil); err != problem(403, "Record outside policy scope.") {
			t.Fatal("scope change accepted")
		}
		call.Input = []byte(`{"amount":1.0}`)
		if _, err := execute(t.Context(), withRow(), call, scope, nil); err != nil {
			t.Fatal(err)
		}
		scope.Writable = []string{}
		if _, err := execute(t.Context(), withRow(), call, scope, nil); err != problem(400, "Field cannot be written: amount") {
			t.Fatal("empty writable list accepted input")
		}
	}
}
