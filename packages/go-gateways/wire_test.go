package gateways

import (
	"encoding/json"
	"os"
	"testing"
)

func TestWireResponses(t *testing.T) {
	raw, err := os.ReadFile("../../tests/fixtures/backend/gateway-responses.json")
	if err != nil {
		t.Fatal(err)
	}
	var tests []struct {
		Body  string
		Cents *int64
	}
	if err := json.Unmarshal(raw, &tests); err != nil {
		t.Fatal(err)
	}
	g := gateway{output: shape{"cents": "integer"}}
	for _, tc := range tests {
		reply, err := g.reply([]byte(tc.Body), "ticket")
		unexpected := tc.Cents == nil && Status(err) != 502
		if unexpected || tc.Cents != nil && (err != nil || reply["cents"] != *tc.Cents) {
			t.Errorf("unexpected reply for %s: %v %v", tc.Body, reply, err)
		}
	}
}
