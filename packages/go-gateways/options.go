package gateways

func known(spec map[string]any) bool {
	for k := range spec {
		switch k {
		case "mode", "input", "output", "operations", "timeoutMs", "concurrency":
		default:
			return false
		}
	}
	return true
}

func limit(spec map[string]any, key string, fallback, maximum int) int {
	v, ok := spec[key]
	if !ok {
		return fallback
	}
	n, ok := integer(v)
	if !ok || n < 1 || n > int64(maximum) {
		return 0
	}
	return int(n)
}

func one(v any) bool {
	n, ok := integer(v)
	return ok && n == 1
}
