package identity

import (
	"strings"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func loginDetails(a *account) (string, string) {
	if a != nil {
		return a.user.ID, a.verifier
	}
	return "unknown", strings.Repeat("0", 48) + ":" + strings.Repeat("0", 128)
}

func newVerifier(body storage.Row) (string, error) {
	password, err := text(body, "password", 256)
	if err != nil {
		return "", err
	}
	return hash(password)
}

func namedAccount(tx storage.Transaction, body storage.Row) (*account, error) {
	name, err := username(body)
	if err != nil {
		return nil, err
	}
	return findAccount(tx, name)
}
