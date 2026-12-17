package main

import (
	"testing"
	"time"
)

func TestAdminDisabled(t *testing.T) {
	assetFixture(t)
	if out := dispatchTo(adminHost(t, false), "GET", "/shop/desk"); out.Code != 404 {
		t.Fatal(out.Code)
	}
	t.Setenv("SRIJIKA_ADMIN_DIST", "")
	if out := dispatchTo(adminHost(t, true), "GET", "/shop/desk"); out.Code != 404 {
		t.Fatal(out.Code)
	}
	t.Setenv("SRIJIKA_ADMIN_DIST", t.TempDir())
	if _, err := (&app{admin: true}).router(time.Second, health{}); err != invalidDist {
		t.Fatal(err)
	}
	adminHost(t, false)
}
