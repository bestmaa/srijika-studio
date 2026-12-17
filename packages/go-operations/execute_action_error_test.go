package operations

import (
	"context"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestActionFailure(t *testing.T) {
	call := sampleCall("cancel")
	call.Input = []byte(`{"grams":100}`)
	for _, failure := range []error{GatewayStopped(), nil} {
		action := func(_ context.Context, _ storage.Transaction, _ Call, row storage.Row) (storage.Row, error) {
			row["id"] = "00000000-0000-0000-0000-000000000000"
			return row, failure
		}
		got, err := execute(t.Context(), withRow(), call, tenantScope(), action)
		want := failure
		if want == nil {
			want = Internal()
		}
		if got != nil || err != want {
			t.Fatalf("bad action output accepted: %v", err)
		}
	}
}
