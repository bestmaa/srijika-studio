package gateways

import "errors"

type failure struct {
	status  int
	message string
}

func (f *failure) Error() string { return f.message }

var (
	invalid       = &failure{400, "Invalid gateway input."}
	denied        = &failure{403, "Gateway unavailable to this operation."}
	badReply      = &failure{502, "Invalid gateway response."}
	stopped       = &failure{502, "Gateway worker stopped."}
	busy          = &failure{503, "Gateway busy or closed."}
	cancelled     = &failure{504, "Gateway call stopped."}
	configuration = errors.New("invalid gateway configuration")
)

// Status returns an HTTP status without exposing transport errors or credentials.
func Status(err error) int {
	if err == nil {
		return 200
	}
	var f *failure
	if errors.As(err, &f) {
		return f.status
	}
	return 500
}
