package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"testing"
)

func TestPrincipalHeaders(t *testing.T) {
	local, db, req := sessionRequest()
	req.Headers["Origin"] = "https://other.test"
	if local.CheckOrigin(req) != operations.OriginDenied() {
		t.Fatal("accepted a foreign cookie write")
	}
	req.Headers["Origin"] = local.origin
	for _, key := range []string{"authorization", "AuThOrIzAtIoN"} {
		req.Headers[key] = ""
		if user, err := local.Principal(t.Context(), req); user != nil || err != operations.Denied() {
			t.Fatal("fell back to local session")
		}
		delete(req.Headers, key)
	}
	if len(db.reads) != 0 {
		t.Fatal("read a session for external credentials")
	}
	user, err := local.Principal(t.Context(), req)
	if err != nil || user == nil || !user.Owner || req.Headers["Cookie"] == "" || req.Headers["cookie"] != "" {
		t.Fatal("expected a non-mutating session lookup")
	}
}
