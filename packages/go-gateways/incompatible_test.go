package gateways

import "strings"

func incompatible() []string {
	const start = `{"version":1,"id":"{id}","output":`
	const valid = start + `{"cents":100}}`
	return []string{
		strings.Repeat(" ", maxFrame) + valid,
		valid + valid,
		strings.Replace(valid, "{id}", "other", 1),
		strings.Replace(valid, ":1,", ":2,", 1),
		start + `{"cents":100},"error":null}`,
		start + `{"cents":100,"cents":200}}`,
		start + `{"cents":100,"note":"extra"}}`,
		start + `{"cents":9007199254740990.5}}`,
		start + `{"cents":9007199254740992}}`,
		start + `{"cents":"100"}}`,
		start + `{"cents":true}}`,
		start + `{}}`,
		start + `null}`,
		"invalid", string([]byte{255}),
	}
}
