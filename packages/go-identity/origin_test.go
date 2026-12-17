package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"testing"
)

func TestOriginAppliesToCombinedCredentials(t *testing.T) {
	local := &Local{origin: "https://shop.test"}
	req := operations.Request{Method: "POST", Headers: map[string]string{
		"cookie": "sj_session=" + random(32), "authorization": "Bearer " + random(32), "origin": "https://other.test",
	}}
	if local.CheckOrigin(req) == nil {
		t.Fatal("accepted foreign write")
	}
	req.Headers["origin"] = local.origin
	if local.CheckOrigin(req) != nil {
		t.Fatal("rejected expected origin")
	}
}
