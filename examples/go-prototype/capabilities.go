package main

func routesMatch(create, read operation) bool {
	return create == (operation{"POST", "/api/orders", "staff", "", 201}) &&
		read == (operation{"GET", create.Path + "/:id", "staff", "", 200})
}

func supported(name string, f field, scalars map[string]string) bool {
	expected := map[string]string{
		"uuid":      "hyphenated-uuid",
		"integer":   "int32",
		"text":      "string",
		"timestamp": "utc-iso8601-milliseconds",
		"boolean":   "boolean",
	}
	kind, ok := expected[f.Type]
	if !ok || kind != scalars[f.Type] || f.References != "" || f.Unique {
		return false
	}
	if name == "id" {
		return true
	}
	return !f.Primary && !(f.Private && f.Writable) && (!f.Required || f.Writable)
}
