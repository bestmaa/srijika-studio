package identity

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"strings"
	"unicode/utf16"
)

func random(n int) string {
	raw := make([]byte, n)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}
func digest(s string) string {
	d := sha256.Sum256([]byte(s))
	return hex.EncodeToString(d[:])
}
func same(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func length(s string) int   { return len(utf16.Encode([]rune(s))) }
func text(body storage.Row, key string, limit int) (string, error) {
	s, ok := body[key].(string)
	if !ok || strings.TrimSpace(s) == "" || length(s) > limit || strings.IndexFunc(s, func(r rune) bool { return r < 32 }) >= 0 {
		return "", problem(400, "Invalid "+key)
	}
	return s, nil
}
