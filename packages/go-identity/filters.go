package identity

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"net/url"
	"strings"
)

func filters(raw string) (storage.Row, error) {
	_, query, _ := strings.Cut(raw, "?")
	params, err := url.ParseQuery(query)
	if err != nil {
		return nil, problem(400, "Invalid request.")
	}
	body := storage.Row{}
	for key, values := range params {
		if len(values) != 1 {
			return nil, problem(400, "Invalid request.")
		}
		body[key] = values[0]
	}
	return body, nil
}
