package identity

func invalidTeamInput() error {
	return problem(400, "Invalid request.")
}

func distinctNames(value any, limit int) ([]string, error) {
	list, ok := value.([]any)
	if !ok || len(list) > limit {
		return nil, invalidTeamInput()
	}
	names := make([]string, 0, len(list))
	seen := make(map[string]bool, len(list))
	for _, item := range list {
		name, ok := item.(string)
		if !ok {
			return nil, invalidTeamInput()
		}
		if !seen[name] {
			names = append(names, name)
			seen[name] = true
		}
	}
	return names, nil
}
