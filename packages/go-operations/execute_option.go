package operations

import "strings"

func (p *queryPlan) option(key, raw string) error {
	name, filter := strings.CutPrefix(key, "filter.")
	if key == "sort" {
		name = strings.TrimPrefix(raw, "-")
	} else if !filter {
		return problem(400, "Unknown query field.")
	}
	field, ok := p.call.Fields[name]
	if !ok || !readable(name, field, p.scope) {
		return problem(400, "Unknown query field.")
	}
	if key == "sort" && field.Sort {
		p.sort = orderBy(name, strings.HasPrefix(raw, "-"))
		return nil
	}
	if !filter || !field.Filter {
		return problem(400, "Unsupported query field.")
	}
	value, err := parameter(p.call.Fields, name, filterValue(field, raw))
	if err == nil {
		p.equal(name, value)
	}
	return err
}
