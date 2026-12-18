package operations

import "testing"

func TestTypedHeaders(t *testing.T) {
	original := map[string]string{"Authorization": "one", "Origin": "outside"}
	req := Request{Headers: original, Body: []byte(`{"ok":true}`)}
	if req.NormalizeHeaders() != nil || string(req.Body) != `{"ok":true}` ||
		req.Headers["authorization"] != "one" || req.Headers["origin"] != "outside" ||
		original["Authorization"] != "one" {
		t.Fatal("typed headers did not match HTTP")
	}
	original["authorization"] = "two"
	req.Headers = original
	if err := req.validate(); err == nil || reject(err).Status != 400 {
		t.Fatal("accepted duplicate credentials")
	}
}
