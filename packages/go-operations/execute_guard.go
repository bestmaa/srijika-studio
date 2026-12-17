package operations

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (p *queryPlan) guard(input storage.Row) error {
	create := p.call.Operation == "create"
	for key, raw := range p.scope.Filter {
		expected, err := parameter(p.call.Fields, key, raw)
		if err != nil {
			return err
		}
		if value, exists := input[key]; exists && value != expected {
			return problem(403, "Record outside policy scope.")
		}
		if create {
			input[key] = expected
		}
	}
	if create {
		return required(p.call.Fields, input)
	}
	if len(input) == 0 {
		return problem(400, "Provide at least one writable field.")
	}
	return nil
}
