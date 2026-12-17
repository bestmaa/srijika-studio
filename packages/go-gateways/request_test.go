package gateways

import (
	"encoding/json"
	"net/http"
	"regexp"
	"testing"
)

var uuid = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)

func checkRequest(t *testing.T, r *http.Request) string {
	if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Shipping") != "enabled" {
		t.Error("incorrect request headers")
	}
	var msg struct {
		Version     int
		ID, Gateway string
		Input       map[string]int
	}
	err := json.NewDecoder(r.Body).Decode(&msg)
	if err != nil || msg.Version != 1 || !uuid.MatchString(msg.ID) || msg.Gateway != "shipping" || msg.Input["grams"] != 250 {
		t.Error("incorrect request", err, msg)
	}
	return msg.ID
}
