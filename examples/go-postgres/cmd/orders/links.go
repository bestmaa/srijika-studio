package main

func (g graph) node(id, kind, label string) {
	g.nodes[id] = object{"id": id, "kind": kind, "label": label}
}
func (g graph) link(from, to, reason string) {
	g.edges[from+"\x00"+to+"\x00"+reason] = object{"from": from, "to": to, "reason": reason}
}
func (g graph) operation(r, op string, fields object) {
	operation, client := r+"/operation/"+op, r+"/client/"+op
	g.node(operation, "operation", r+" · "+op)
	g.node(client, "client", r+"."+op)
	g.link(client, operation, "Calls operation")
	g.link(operation, r, "Registered on resource")
	for name, f := range fields {
		g.field(operation, r, op, name, f.(object))
	}
}
