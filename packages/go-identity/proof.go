package identity

import (
	"strings"
)

const proofName = "owner-setup.txt"

func invalidProof() error { return problem(403, "Check the installation code.") }
func (l *Local) ensure() error {
	if !l.admin {
		return problem(404, "Invalid request.")
	}
	_, err := l.proof(true)
	return err
}
func (l *Local) verify(value string) error {
	if !l.admin {
		return problem(404, "Invalid request.")
	}
	expected, err := l.proof(false)
	if err != nil {
		return err
	}
	if !same(strings.TrimSpace(value), expected) {
		return invalidProof()
	}
	return nil
}
