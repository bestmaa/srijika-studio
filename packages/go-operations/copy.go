package operations

import (
	"maps"
	"slices"
)

func (call Call) clone() Call {
	if call.Account != nil {
		value := *call.Account
		call.Account = &value
	}
	call.Fields = maps.Clone(call.Fields)
	call.InputFields = maps.Clone(call.InputFields)
	call.Input = slices.Clone(call.Input)
	call.Query = maps.Clone(call.Query)
	for key, items := range call.Query {
		call.Query[key] = slices.Clone(items)
	}
	return call
}
func (req Request) clone() Request {
	req.Body = slices.Clone(req.Body)
	req.Headers = maps.Clone(req.Headers)
	return req
}
