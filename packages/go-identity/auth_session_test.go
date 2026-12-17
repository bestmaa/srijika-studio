package identity

import (
	"strings"
	"testing"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

func TestSessionRotation(t *testing.T) {
	local, tx := &Local{}, &authTrace{}
	old := random(32)
	req := operations.Request{Headers: map[string]string{"cookie": "sj_session=" + old}}
	user := User{ID: "id", Username: "alice"}
	out, err := local.issueSession(tx, req, user)
	if err != nil || len(tx.writes) != 3 {
		t.Fatal("session issuance failed")
	}
	req.Headers["cookie"] = out.Cookie
	fresh := token(req)
	if fresh == "" || fresh == old || tx.writes[0].args[0] != digest(old) || tx.writes[1].args[1] != digest(fresh) {
		t.Fatal("incorrect token replacement")
	}
	if !strings.HasSuffix(out.Cookie, "Max-Age=28800; Secure") || tx.writes[2].args[1] != "auth.sign-in" {
		t.Fatal("missing cookie lifetime, secure flag or audit")
	}
}
