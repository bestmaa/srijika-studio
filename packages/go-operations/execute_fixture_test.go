package operations

import (
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
	"net/url"
)

const sampleID = "12345678-1234-1234-1234-123456789abc"

func sampleCall(op string) Call {
	call := Call{Resource: "orders", Operation: op, Query: url.Values{},
		Fields: map[string]Field{
			"id":     {Type: "uuid", Primary: true},
			"note":   {Type: "text", Writable: true},
			"amount": {Type: "integer", Writable: true, Filter: true, Sort: true},
			"paid":   {Type: "boolean", Filter: true},
			"tenant": {Type: "text", Private: true, Required: true},
		},
		InputFields: map[string]Field{"grams": {Type: "integer", Required: true}},
	}
	if op != "create" && op != "list" {
		call.ID = sampleID
	}
	return call
}

func tenantScope() Scope { return Scope{Filter: storage.Row{"tenant": "A"}} }
