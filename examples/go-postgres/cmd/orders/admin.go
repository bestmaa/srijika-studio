package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"net/url"
	"srijika.local/service/model"
)

func (a *app) adminPage(ctx context.Context, req model.Request) model.Reply {
	u, err := url.ParseRequestURI(req.Path)
	if err != nil || req.Method != "GET" || u.Path != "/api/_admin/capabilities" {
		return model.Reply{Status: 404, Body: map[string]string{"error": "Unknown operation."}}
	}
	user, err := a.local.Principal(ctx, operations.Request(req))
	_, bearer := req.Headers["authorization"]
	if err != nil || user == nil || !user.Owner || bearer {
		return model.Reply{Status: 403, Body: map[string]string{"error": "Administration access required."}}
	}
	reply := a.Capabilities(ctx, "editor", u.Query().Get("resource"), u.Query().Get("id"))
	if reply.Status == 200 {
		reply.Body = map[string]any{"resources": reply.Body, "canManage": false, "canExplore": false}
	}
	return model.Reply(reply)
}
