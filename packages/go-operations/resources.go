package operations

func describe(results map[string]map[string]any) Reply {
	resources := map[string]any{}
	for key, ops := range results {
		resources[key] = map[string]any{"operations": ops}
	}
	return Reply{200, resources}
}
