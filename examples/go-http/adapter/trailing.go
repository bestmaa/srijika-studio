package adapter

import (
	"net/http"
	"strings"

	"srijika.local/service"
)

func (a *Adapter) WithTrailingSlashes(next http.Handler, ops []service.Operation) http.Handler {
	routes := make(map[string][]service.Operation)
	for _, op := range ops {
		if strings.HasSuffix(op.Path, "/") {
			routes[op.Method] = append(routes[op.Method], op)
		}
	}
	if len(routes) == 0 {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") {
			for _, op := range routes[r.Method] {
				if matches(op, r) {
					a.handle(w, r, nil)
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}
