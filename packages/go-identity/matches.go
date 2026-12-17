package identity

import "strings"

func matches(password, stored string) bool {
	salt, expected, ok := strings.Cut(stored, ":")
	valid := ok && saltPattern.MatchString(salt) && len(expected) == 128
	if !valid {
		salt = strings.Repeat("0", 48)
	}
	actual, err := derive(password, salt)
	return err == nil && valid && same(expected, actual)
}
