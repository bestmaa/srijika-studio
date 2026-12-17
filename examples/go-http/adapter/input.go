package adapter

import (
	"encoding/json"
	"mime"
	"net/http"
	"strings"
	"unicode/utf8"
)

func validate(method, contentType string, data []byte) int {
	if method != http.MethodPost && method != http.MethodPatch {
		if len(data) != 0 {
			return 400
		}
		return 0
	}
	media, _, err := mime.ParseMediaType(contentType)
	if err != nil || media != "application/json" {
		return 415
	}
	if !utf8.Valid(data) || !json.Valid(data) {
		return 400
	}
	return 0
}

func validHeader(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsAny(value, "\r\n\x00")
}
