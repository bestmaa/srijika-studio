package sqlite

import "strings"

func (s *statement) replace(token string) string {
	key := strings.ToLower(token)
	switch key {
	case "jsonb_array_elements_text":
		return "json_each"
	case "gen_random_uuid()":
		return localUUID
	case "asc":
		return "ASC NULLS LAST"
	case "desc":
		return "DESC NULLS FIRST"
	case "::jsonb", "::text":
		return ""
	}
	if strings.HasPrefix(key, "for") {
		return ""
	}
	if strings.HasPrefix(key, "owner") || strings.HasPrefix(key, "active") {
		words := strings.Fields(key)
		s.flags[words[len(words)-1]] = true
	}
	return s.relation(token)
}
