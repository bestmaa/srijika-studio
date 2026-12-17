export const goGateway = String.raw`package service

import (
	"context"
	_ "embed"
	"github.com/bestmaa/srijika-studio/packages/go-gateways"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

//go:embed gateways.json
var contracts []byte

func OpenBindings(root string, endpoints map[string]gateways.Binding) (operations.Hooks, func(), error) {
	client, err := gateways.New(root, contracts, endpoints)
	if err != nil {
		return operations.Hooks{}, nil, err
	}
	return bindings(client), client.Close, nil
}

func bindGateway[R, I any](client *gateways.Client, name string, fn func(context.Context, storage.Transaction, operations.Call, R, I, gateways.Bound) (R, error)) operations.Action {
	bound := client.ForOperation(name)
	return operations.Bind(func(ctx context.Context, tx storage.Transaction, call operations.Call, row R, input I) (R, error) {
		if call.Resource+"."+call.Operation != name {
			return row, operations.Denied()
		}
		result, err := fn(ctx, tx, call, row, input, bound)
		if err != nil && gateways.Status(err) != 500 {
			return row, operations.GatewayFailure(gateways.Status(err))
		}
		return result, err
	})
}
`;
