package main

import (
	"context"
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"net/url"
	"srijika.local/service/model"
)

func (a *app) capabilities(ctx context.Context, user *identity.Access, path *url.URL) model.Reply {
	params, err := url.ParseQuery(path.RawQuery)
	if err != nil || len(params["resource"]) > 1 || len(params["id"]) > 1 {
		return model.Reply{Status: 400, Body: map[string]string{"error": "Invalid query parameters."}}
	}
	reply := a.CapabilitiesFor(ctx, managed(user), params.Get("resource"), params.Get("id"))
	if reply.Status == 200 {
		reply.Body = map[string]any{"resources": reply.Body, "canManage": user.Owner, "canExplore": user.Allows("admin.graph")}
	}
	return model.Reply(reply)
}
