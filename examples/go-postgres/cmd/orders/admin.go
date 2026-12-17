package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"net/url"
	"srijika.local/service/model"
)

func (a *app) adminPage(ctx context.Context, req model.Request) model.Reply {
	path, err := url.ParseRequestURI(req.Path)
	if err != nil || req.Method != "GET" || path.Path != "/api/_admin/capabilities" && path.Path != "/api/_admin/graph" {
		return model.Reply{Status: 404, Body: map[string]string{"error": "Unknown operation."}}
	}
	graph := path.Path == "/api/_admin/graph"
	user, err := a.local.Access(ctx, operations.Request(req))
	_, bearer := req.Headers["authorization"]
	if err != nil || bearer || !user.Allows("admin.access") || graph && !user.Allows("admin.graph") {
		reason := "Administration access required."
		if graph {
			reason = "Access denied."
		}
		return model.Reply{Status: 403, Body: map[string]string{"error": reason}}
	}
	if graph {
		return a.graph(ctx, managed(user))
	}
	return a.capabilities(ctx, user, path)
}
