package operations

func (r *Registry) Operations() []Operation {
	list := make([]Operation, len(r.routes))
	for i, route := range r.routes {
		list[i] = route.Operation
	}
	return list
}
