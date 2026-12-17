package main

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"slices"
	"srijika.local/service"
)

func managed(access *identity.Access) operations.Actor {
	return operations.Actor{Principal: access.ID,
		Account: &operations.Account{ID: access.ID, Username: access.Username, Owner: access.Owner},
		Permit:  func(method, template string) bool { return access.Allows(method + " " + template) },
	}
}
func routeCodes() []string {
	var codes []string
	for _, op := range service.Operations() {
		codes = append(codes, op.Method+" "+op.Path)
	}
	slices.Sort(codes)
	return codes
}
