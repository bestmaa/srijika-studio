package main

import (
	"encoding/json"
	"errors"
)

var unsupported = errors.New("Expected the version 1 Orders model with staff read and create operations.")

func newAPI(data []byte) (*api, error) {
	var ir model
	if json.Unmarshal(data, &ir) != nil || ir.Kind != "srijika.backend" || ir.Version != 1 || len(ir.Resources) != 1 {
		return nil, unsupported
	}
	orders := ir.Resources[0]
	create, read := orders.Operations["create"], orders.Operations["read"]
	if orders.ID != "orders" || !routesMatch(create, read) {
		return nil, unsupported
	}
	key := orders.Fields["id"]
	if key.Type != "uuid" || !key.Primary || key.Private || key.Writable {
		return nil, unsupported
	}
	for name, f := range orders.Fields {
		if !supported(name, f, ir.Scalars) {
			return nil, unsupported
		}
	}
	return &api{create, read, orders.Fields, repository{rows: make(map[string]row)}}, nil
}
