package identity

import (
	"regexp"
	"strings"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

var usernamePattern = regexp.MustCompile("^[a-zA-Z][a-zA-Z0-9._-]*$")

func username(body storage.Row) (string, error) {
	name, err := text(body, "username", 64)
	if err != nil {
		return "", err
	}
	if !usernamePattern.MatchString(name) {
		return "", problem(400, "Invalid request.")
	}
	return strings.ToLower(name), nil
}

func decodeUser(row storage.Row) (*User, error) {
	id, _ := row["id"].(string)
	name, _ := row["username"].(string)
	owner, ok := row["owner"].(bool)
	if id == "" || name == "" || !ok {
		return nil, internal()
	}
	return &User{ID: id, Username: name, Owner: owner}, nil
}
