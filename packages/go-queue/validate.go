package queue

func validRows[T any](rows []entry) bool {
	ids, tokens := map[string]bool{}, map[string]bool{}
	total := 0
	for _, e := range rows {
		if _, err := payload[T](e.Payload); err != nil {
			return false
		}
		if ids[e.ID] || !e.valid() || !e.validState() {
			return false
		}
		ids[e.ID] = true
		if e.Token != "" {
			if tokens[e.Token] {
				return false
			}
			tokens[e.Token] = true
		}
		total += len(e.Payload)
	}
	return total <= maxTotalPayload
}
