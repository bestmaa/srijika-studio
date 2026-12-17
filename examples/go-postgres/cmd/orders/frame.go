package main

import (
	"bytes"
	"context"
	"encoding/json"
	"srijika.local/service/model"
	"unicode/utf8"
)

type frame struct {
	model.Reply
	Headers map[string]string "json:\"headers,omitempty\""
}

func process(s *app, line []byte) frame {
	var req model.Request
	d := json.NewDecoder(bytes.NewReader(line))
	d.DisallowUnknownFields()
	if !utf8.Valid(line) || !json.Valid(line) || d.Decode(&req) != nil {
		return frame{Reply: model.Reply{Status: 400, Body: map[string]string{"error": "Invalid input."}}}
	}
	reply, cookie := s.module(context.Background(), req)
	result := frame{Reply: reply}
	if cookie != "" {
		result.Headers = map[string]string{"set-cookie": cookie}
	}
	return result
}
