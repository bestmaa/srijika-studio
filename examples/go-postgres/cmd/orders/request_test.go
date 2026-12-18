package main

import (
	"encoding/json"
	"srijika.local/service/model"
	"testing"
)

func TestDirectHeaders(t *testing.T) {
	var req model.Request
	frame := `{"method":"GET","path":"/api/orders","headers":{"Authorization":"Bearer first","Origin":"https://other.invalid","COOKIE":"k=v"}}`
	if json.Unmarshal([]byte(frame), &req) != nil || req.Headers["authorization"] != "Bearer first" || req.Headers["origin"] != "https://other.invalid" || req.Headers["cookie"] != "k=v" {
		t.Fatal("direct headers did not match HTTP")
	}
	for _, fields := range []string{
		`"headers":{"authorization":"one","Authorization":"two"}`,
		`"headers":{"authorization":"one","authorization":"two"}`,
		`"headers":{"authorization":"one","authori\u007aation":"two"}`,
		`"headers":{"authorization":"one"},"Headers":{}`,
		`"headers":{"authorization":null}`,
		`"token":"unknown"`,
	} {
		if json.Unmarshal([]byte(`{"method":"GET","path":"/api/orders",`+fields+"}"), &req) == nil {
			t.Fatal("accepted invalid direct request")
		}
	}
}
