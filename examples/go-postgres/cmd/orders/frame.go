package main

import (
	"bytes"
	"context"
	"encoding/json"
	"example.org/orders-http/adapter"
	"srijika.local/service/model"
	"unicode/utf8"
)

func process(s adapter.Dispatcher, line []byte) model.Reply {
	var req model.Request
	d := json.NewDecoder(bytes.NewReader(line))
	d.DisallowUnknownFields()
	if !utf8.Valid(line) || !json.Valid(line) || d.Decode(&req) != nil {
		return model.Reply{Status: 400, Body: map[string]string{"error": "Invalid input."}}
	}
	return s.Dispatch(context.Background(), req)
}
