package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"srijika.local/service/model"
)

type object = map[string]any
type graph struct{ nodes, edges map[string]object }

func (a *app) graph(ctx context.Context, actor operations.Actor) model.Reply {
	reply := a.CapabilitiesFor(ctx, actor, "", "")
	if reply.Status != 200 {
		return model.Reply(reply)
	}
	view := graph{map[string]object{}, map[string]object{}}
	for r, spec := range reply.Body.(object) {
		view.node(r, "resource", r)
		for op, info := range spec.(object)["operations"].(object) {
			view.operation(r, op, info.(object)["fields"].(object))
		}
	}
	return model.Reply{Status: 200, Body: view.render()}
}
