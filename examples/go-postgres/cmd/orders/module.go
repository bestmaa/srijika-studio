package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"srijika.local/service/model"
	"strings"
)

func (a *app) module(ctx context.Context, req model.Request) (model.Reply, string) {
	if a.local != nil && strings.HasPrefix(req.Path, "/api/_modules/") {
		out := a.local.Handle(ctx, operations.Request(req))
		return model.Reply{Status: out.Status, Body: out.Body}, out.Cookie
	}
	if a.admin && strings.HasPrefix(req.Path, "/api/_admin/") {
		return a.adminPage(ctx, req), ""
	}
	return a.Dispatch(ctx, req), ""
}
