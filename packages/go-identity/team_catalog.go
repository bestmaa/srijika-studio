package identity

import (
	"strings"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) roleCodes() []string {
	builtins := []string{
		"files.read", "files.write", "notifications.send", "notifications.deliver",
		"reports.read", "reports.write", "inventory.read", "inventory.write",
		"admin.access", "admin.graph",
	}
	return append(builtins, l.routes...)
}

func (l *Local) catalog() (storage.Row, error) {
	routes := make([]storage.Row, 0, len(l.routes))
	for _, code := range l.routes {
		method, path, ok := strings.Cut(code, " ")
		if !ok || method == "" || path == "" {
			return nil, internal()
		}
		routes = append(routes, storage.Row{"method": method, "path": path, "code": code})
	}
	return storage.Row{"permissions": l.roleCodes(), "routes": routes}, nil
}
