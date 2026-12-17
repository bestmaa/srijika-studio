package main

import (
	"strconv"
	"testing"
)

func TestAdminBuild(t *testing.T) {
	dir := assetFixture(t)
	host := adminHost(t, true)
	writeBuild(t, dir, "admin.js", "later contents")
	for path, body := range map[string]string{"": "index.html", "/": "index.html", "/team/orders-1_A?edit=yes": "index.html",
		"/admin.json": assetMetadata, "/admin.js": "admin.js", "/admin.css": "admin.css"} {
		for _, method := range []string{"GET", "HEAD"} {
			out := dispatchTo(host, method, "/shop/desk"+path)
			want := body
			if method == "HEAD" {
				want = ""
			}
			if out.Code != 200 || out.Body.String() != want || out.Header().Get("Content-Length") != strconv.Itoa(len(body)) {
				t.Fatal(method, path, out.Code)
			}
			headers(t, out.Header(), body)
		}
	}
}
