package sqlite

import "strings"

func (s *statement) relation(token string) string {
	if token[0] == '\'' || (token[0] == '"' && !strings.Contains(token, `".`)) {
		return token
	}
	schema, name, ok := strings.Cut(token, ".")
	schema = strings.Trim(strings.ToLower(schema), `"`)
	if !ok || (schema != "srijika_data" && schema != "srijika_meta") {
		return token
	}
	if schema == "srijika_meta" {
		return `"srijika_migrations"`
	}
	name = strings.Trim(strings.ToLower(name), `"`)
	if s.table != "" && s.table != name {
		s.joined = true
	}
	s.table = name
	return `"srijika_data_` + name + `"`
}
