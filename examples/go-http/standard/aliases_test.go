package standard

import (
	"example.org/orders-http/adapter"
	"net/http"
	"net/http/httptest"
	"srijika.local/service"
	"testing"
)

func TestDifferentMethodsMayShareSegments(t *testing.T) {
	mux := http.NewServeMux()
	register(mux, &adapter.Adapter{}, []service.Operation{
		{Method: "GET", Path: "/api/orders/:id"},
		{Method: "POST", Path: "/api/orders/quick"},
	}, 404)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("DELETE", "/api/orders/quick", nil))
	if w.Code != 404 {
		t.Fatal(w.Code)
	}
}
