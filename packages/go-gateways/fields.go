package gateways

import "regexp"

type shape map[string]string

var identifier = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,62}$`)

func fields(v any) shape {
	obj, ok := v.(map[string]any)
	if !ok || len(obj) > 32 {
		return nil
	}
	result := make(shape)
	for name, kind := range obj {
		t, _ := kind.(string)
		if !identifier.MatchString(name) || name == "constructor" || name == "prototype" {
			return nil
		}
		if t != "text" && t != "integer" && t != "boolean" {
			return nil
		}
		result[name] = t
	}
	return result
}
