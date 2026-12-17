package operations

import (
	"errors"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type failure struct {
	status  int
	message string
}

func (f failure) Error() string                { return f.message }
func problem(status int, message string) error { return failure{status, message} }
func Denied() error                            { return problem(403, "Operation forbidden.") }
func Internal() error                          { return problem(500, "Operation failed.") }
func GatewayStopped() error                    { return problem(502, "Gateway worker stopped.") }
func reject(err error) Reply {
	var f failure
	if !errors.As(err, &f) {
		status := storage.Status(err)
		f = failure{status, map[int]string{
			400: "Invalid value.", 403: "Operation forbidden.", 404: "Record not found.",
			409: "The operation conflicts with existing data.", 500: "Operation failed.",
			503: "Service busy.", 504: "Request cancelled.",
		}[status]}
	}
	return Reply{f.status, map[string]string{"error": f.message}}
}
