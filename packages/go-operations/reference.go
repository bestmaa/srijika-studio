package operations

import "strings"

func (s *Service) public(target string) bool {
	resource, key, ok := strings.Cut(target, ".")
	if !ok {
		return false
	}
	for _, r := range s.routes {
		if r.Resource != resource {
			continue
		}
		field, exists := r.Fields[key]
		return exists && !field.Private
	}
	return false
}
