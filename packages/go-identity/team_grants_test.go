package identity

import "testing"

func TestGrantCodesMatchExactTemplates(t *testing.T) {
	const cancel = "POST /api/orders/:id/cancel"
	local := &Local{routes: []string{cancel}}
	codes, err := local.grantCodes([]any{cancel, "files.read", "admin.access", cancel})
	if err != nil || string(codes) != `["POST /api/orders/:id/cancel","files.read","admin.access"]` {
		t.Fatal("expected distinct permissions in request order")
	}
	codes, err = local.grantCodes([]any{})
	if err != nil || string(codes) != "[]" {
		t.Fatal("empty grants must clear a role")
	}
	for _, code := range []any{
		nil, true, "owner", "audit.read", "audit.purge", "admin.*",
		"POST /api/orders/1/cancel", "POST /api/orders/:id/cancel/",
		"post /api/orders/:id/cancel", "GET /api/orders/:id/cancel", "POST /api/*",
	} {
		if _, err := local.grantCodes([]any{cancel, code}); err != invalidTeamInput() {
			t.Errorf("accepted unsupported permission %v", code)
		}
	}
}
