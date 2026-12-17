package operations

import "strconv"

type queryPlan struct {
	call                   Call
	scope                  Scope
	table, condition, sort string
	limit, offset          int64
	args                   []any
}

func (p *queryPlan) bind(value any) string {
	p.args = append(p.args, value)
	return "$" + strconv.Itoa(len(p.args))
}

func (p *queryPlan) equal(key string, value any) {
	clause := column(key) + " IS NULL"
	if value != nil {
		clause = column(key) + " = " + p.bind(value)
	}
	if p.condition == "" {
		p.condition = " WHERE " + clause
	} else {
		p.condition += " AND " + clause
	}
}
