//go:build !unix

package identity

func (l *Local) proof(bool) (string, error) {
	return "", problem(503, "Use a Unix host for local setup.")
}
func (l *Local) clear() {}
