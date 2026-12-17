package gateways

import (
	"net/http"
	"regexp"
	"strings"
)

var token = regexp.MustCompile("^[!#$%&'*+.^_`|\x7ea-zA-Z0-9-]+$")

func headers(src map[string]string) http.Header {
	h := http.Header{}
	for k, v := range src {
		key := http.CanonicalHeaderKey(k)
		switch key {
		case "Host", "Upgrade", "Connection", "Transfer-Encoding", "Content-Length", "Trailer", "Proxy-Authorization":
			return nil
		}
		if !token.MatchString(key) || h[key] != nil || strings.ContainsAny(v, "\r\n\x00") {
			return nil
		}
		h.Set(key, v)
	}
	h.Set("Content-Type", "application/json")
	return h
}
