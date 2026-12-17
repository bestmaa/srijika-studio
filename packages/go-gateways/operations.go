package gateways

import (
	"regexp"
	"strings"
)

var action = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}\.[a-z][a-z0-9-]*$`)

func operations(v any) map[string]bool {
	names, ok := v.([]any)
	if !ok || len(names) > 128 {
		return nil
	}
	result := make(map[string]bool)
	for _, item := range names {
		name, _ := item.(string)
		if !action.MatchString(name) {
			return nil
		}
		_, op, _ := strings.Cut(name, ".")
		switch op {
		case "list", "read", "create", "update", "delete":
			return nil
		}
		result[name] = true
	}
	return result
}
