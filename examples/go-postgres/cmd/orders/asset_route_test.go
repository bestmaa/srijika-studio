package main

import "testing"

func TestAdminPaths(t *testing.T) {
	assetFixture(t)
	host := adminHost(t, true)
	for _, suffix := range []string{"extra", "/../", "/team/..", "/%2e%2e", "/admin%2ejs", "/admin.js/other",
		"/admin.js/", "/index.html", "//team", "/.private", "/other.txt", "/a%2fb", "/team/"} {
		out := dispatchTo(host, "GET", "/shop/desk"+suffix)
		if out.Code != 404 || out.Header().Get("Location") != "" {
			t.Fatal(suffix, out.Code)
		}
	}
	for _, method := range []string{"POST", "PUT", "DELETE", "OPTIONS"} {
		if out := dispatchTo(host, method, "/shop/desk"); out.Code != 404 {
			t.Fatal(method, out.Code)
		}
	}
	if out := dispatchTo(host, "GET", "/readyz"); out.Code != 200 {
		t.Fatal(out.Code)
	}
}
