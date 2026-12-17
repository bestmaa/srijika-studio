package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"testing"
)

func TestAccessHeaders(t *testing.T) {
	local, db, req := sessionRequest()
	req.Headers["oRIGIN"] = local.origin
	if access, err := local.Access(t.Context(), req); access != nil || err == nil {
		t.Fatal("accepted duplicate origin")
	}
	delete(req.Headers, "oRIGIN")
	req.Headers["Authorization"] = "Bearer invalid"
	if access, err := local.Access(t.Context(), req); access != nil || err != operations.Denied() {
		t.Fatal("fell back to local grants")
	}
	delete(req.Headers, "Authorization")
	if len(db.reads) != 0 {
		t.Fatal("read grants before validating headers")
	}
	access, err := local.Access(t.Context(), req)
	if err != nil || access == nil || !access.Owner {
		t.Fatal("expected current grants")
	}
}
