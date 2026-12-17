package routing

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"srijika.local/service"
)

func TestPrivateRouteTable(t *testing.T) {
	ops := service.Operations()
	first := ops[0]
	ops[0].Policy = "unrelated"
	if service.Operations()[0] != first {
		t.Fatal("changing a copy changed routing state")
	}
}

func TestAliases(t *testing.T) {
	handler := Canonical(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("noncanonical URL reached a handler") }))
	for _, url := range []string{"/api/%6frders", "/api/other/../orders", "/api//orders", "/api/orders/", "/api/orders/a%2Fb"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		if w.Code != 404 || w.Header().Get("Location") != "" {
			t.Errorf("%s returned %d", url, w.Code)
		}
	}
}
