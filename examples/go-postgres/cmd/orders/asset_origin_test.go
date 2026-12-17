package main

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestAssetHostKeepsOriginChecks(t *testing.T) {
	assetFixture(t)
	t.Setenv("SRIJIKA_ADMIN_ENABLED", "true")
	t.Setenv("SRIJIKA_ORIGIN", "")
	server := httptest.NewUnstartedServer(nil)
	origin := "http://" + server.Listener.Addr().String()
	db := signedIn{migrations{{"id": "14ab9410-5f5c-4750-908b-123020ae3049", "username": "owner", "owner": true, "expires": "9999999999999"}}}
	a, err := application(db, t.TempDir(), origin)
	if err != nil {
		t.Fatal(err)
	}
	server.Config.Handler, err = a.router(time.Second, health{db: db})
	if err != nil {
		t.Fatal(err)
	}
	server.Start()
	defer server.Close()
	signOutAt(t, server, "https://other.invalid", 403)
	signOutAt(t, server, origin, 200)
}
