package main

func (g graph) field(operation, r, op, name string, access object) {
	id := r + "/field/" + name
	g.node(id, "field", r+"."+name)
	if op != "delete" && access["read"] == true {
		g.link(operation, id, "May return field")
	}
	if access["write"] == true {
		g.link(operation, id, "Validates writable input")
	}
	if op == "list" && access["filter"] == true {
		filter := r + "/filter/" + name
		g.node(filter, "filter", r+"."+name+" filter")
		g.link(filter, id, "Filters field")
		g.link(operation, filter, "Accepts filter")
	}
}
