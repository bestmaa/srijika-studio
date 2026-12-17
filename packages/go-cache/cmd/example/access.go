package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func authorize(user account) cache.Authorize {
	return func(_ context.Context, rec cache.Record) (cache.Scope, error) {
		if !user.route || rec.Tenant != "restaurant" || rec.ID != "27" || user.department != "lunch" {
			return cache.Scope{}, forbidden
		}
		fields := []string{"id", "status"}
		if user.totals {
			fields = append(fields, "total")
		}
		return cache.Scope{
			Actor: user.id, Policy: "orders.read/lunch/v1",
			Fields: fields, Cacheable: true,
		}, nil
	}
}
