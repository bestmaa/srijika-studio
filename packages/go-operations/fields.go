package operations

func (s *Service) fieldsFor(call Call, scope Scope) map[string]any {
	fields := map[string]any{}
	for name, f := range call.Fields {
		read := readable(name, f, scope)
		_, scoped := scope.Filter[name]
		write := (call.Operation == "create" || call.Operation == "update") && !scoped && writable(name, f, scope)
		if !read && !write {
			continue
		}
		item := map[string]any{
			"type": f.Type, "nullable": !(f.Required || f.Primary), "writable": f.Writable,
			"filter": read && f.Filter, "sort": read && f.Sort, "read": read, "write": write,
		}
		if s.public(f.References) {
			item["references"] = f.References
		}
		fields[name] = item
	}
	return fields
}
