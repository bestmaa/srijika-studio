package router

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"example.org/orders-http/adapter"
	"github.com/go-chi/chi/v5"
	"srijika.local/service"
)

func TestMount(t *testing.T) {
	a, err := adapter.New(service.New(service.NewMemory()), adapter.Options{Concurrency: 2, Deadline: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	mux := chi.NewRouter()
	mux.Get("/health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	Mount(mux, a)
	for path, expected := range map[string]int{"/health": 204, "/api/orders": 403, "/api/other": 404} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != expected {
			t.Errorf("%s returned %d, want %d", path, w.Code, expected)
		}
	}
}
