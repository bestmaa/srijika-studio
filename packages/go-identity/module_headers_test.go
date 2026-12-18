package identity

import "testing"

func TestModuleHeaders(t *testing.T) {
	local, db, req := sessionRequest()
	req.Path = "/api/_modules/auth/sign-out"
	req.Body = []byte("{}")
	req.Headers["Content-Type"] = "application/json"
	req.Headers["Origin"] = "https://other.test"
	if result := local.Handle(t.Context(), req); result.Status != 403 {
		t.Fatalf("foreign origin status %d", result.Status)
	}
	req.Headers["Origin"] = local.origin
	req.Headers["cookie"] = req.Headers["Cookie"]
	if result := local.Handle(t.Context(), req); result.Status != 400 {
		t.Fatalf("duplicate cookie status %d", result.Status)
	}
	if local.CheckOrigin(req) == nil || len(db.reads)+len(db.writes) != 0 {
		t.Fatal("accepted ambiguous credentials")
	}
	delete(req.Headers, "cookie")
	if result := local.Handle(t.Context(), req); result.Status != 200 || result.Cookie == "" {
		t.Fatalf("sign-out status %d", result.Status)
	}
}
