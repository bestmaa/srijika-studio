package identity

type User struct {
	ID       string "json:\"id\""
	Username string "json:\"username\""
	Owner    bool   "json:\"owner\""
}
type Outcome struct {
	Status int    "json:\"status\""
	Body   any    "json:\"body\""
	Cookie string "json:\"-\""
}
type failure struct {
	status  int
	message string
}

func (f failure) Error() string                { return f.message }
func problem(status int, message string) error { return failure{status, message} }
func internal() error                          { return problem(500, "Operation failed.") }
func data(value any) Outcome                   { return Outcome{Status: 200, Body: map[string]any{"data": value}} }
func reject(status int, reason string) Outcome {
	return Outcome{Status: status, Body: map[string]string{"error": reason}}
}
