package operations

import "testing"

func TestCapabilityReference(t *testing.T) {
	s := Service{routes: []endpoint{{
		Operation: Operation{Resource: "items"},
		Fields:    map[string]Field{"id": {Primary: true}, "code": {Private: true}},
	}}}
	for ref, visible := range map[string]bool{"items.id": true, "items.code": false, "orders.id": false, "invalid": false} {
		call := Call{Operation: "create", Fields: map[string]Field{"item": {Type: "uuid", References: ref}}}
		info := s.fieldsFor(call, Scope{})["item"].(map[string]any)
		actual, ok := info["references"]
		if ok != visible || ok && actual != ref {
			t.Fatal("reference visibility mismatch")
		}
	}
}
