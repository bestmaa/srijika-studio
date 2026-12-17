package adapter

import (
	"net/http"
	"strings"
)

func headers(r *http.Request) (map[string]string, bool) {
	result := map[string]string{"host": r.Host}
	for name, values := range r.Header {
		key, sep := strings.ToLower(name), ", "
		switch key {
		case "cookie":
			sep = "; "
		case "authorization", "proxy-authorization", "x-api-key", "content-type", "content-length", "host":
			if _, found := result[key]; found || len(values) != 1 {
				return nil, false
			}
		}
		value := strings.Join(values, sep)
		if !validHeader(value) {
			return nil, false
		}
		if previous, found := result[key]; found {
			value = previous + sep + value
		}
		result[key] = value
	}
	return result, true
}
