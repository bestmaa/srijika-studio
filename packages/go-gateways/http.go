package gateways

import (
	"bytes"
	"context"
	"net/http"
	"net/url"
)

func remote(b Binding) (transport, error) {
	u, err := url.Parse(b.URL)
	h := headers(b.Headers)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.Fragment != "" || h == nil {
		return nil, configuration
	}
	return func(ctx context.Context, data []byte) ([]byte, error) {
		req, err := http.NewRequestWithContext(ctx, "POST", b.URL, bytes.NewReader(data))
		if err != nil {
			return nil, badReply
		}
		req.Header = h.Clone()
		req.GetBody = nil
		return post(req)
	}, nil
}
