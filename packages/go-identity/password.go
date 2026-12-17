package identity

import (
	"encoding/hex"
	"golang.org/x/crypto/scrypt"
	"regexp"
)

var saltPattern = regexp.MustCompile("^[a-fA-F0-9]{48}$")
var slots = make(chan struct{}, 4)

// All three runtimes use the printable hexadecimal salt as UTF-8 bytes.
func derive(password, salt string) (string, error) {
	slots <- struct{}{}
	defer func() { <-slots }()
	result, err := scrypt.Key([]byte(password), []byte(salt), 16384, 8, 1, 64)
	if err != nil {
		return "", internal()
	}
	return hex.EncodeToString(result), nil
}
func hash(password string) (string, error) {
	if n := length(password); n < 12 || n > 256 {
		return "", problem(400, "Use 12 to 256 characters.")
	}
	salt := random(24)
	encoded, err := derive(password, salt)
	return salt + ":" + encoded, err
}
