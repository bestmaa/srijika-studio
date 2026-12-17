package gateways

import (
	"io"
	"net/http"
)

// Use a single round trip, without redirect, proxy, compression or connection reuse.
func post(req *http.Request) ([]byte, error) {
	t := http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: maxFrame}
	res, err := t.RoundTrip(req)
	if err != nil {
		return nil, badReply
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, badReply
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxFrame+1))
	if err != nil || len(data) > maxFrame {
		return nil, badReply
	}
	return data, nil
}
