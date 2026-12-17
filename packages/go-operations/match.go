package operations

import "strings"

func (s *Service) match(method, path string) (endpoint, string, error) {
	parts := strings.Split(path, "/")
	for _, route := range s.routes {
		if route.Method != method {
			continue
		}
		pattern := strings.Split(route.Path, "/")
		if len(pattern) != len(parts) {
			continue
		}
		id, ok := "", true
		for i, key := range pattern {
			if key == ":id" && parts[i] != "" && parts[i] != "." && parts[i] != ".." {
				id = parts[i]
			} else if key != parts[i] {
				ok = false
				break
			}
		}
		if ok {
			return route, id, nil
		}
	}
	return endpoint{}, "", problem(404, "Unknown operation.")
}
