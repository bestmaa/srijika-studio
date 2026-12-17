export const goContract = String.raw`package model

import (
	"encoding/json"
	"errors"
)

type Request struct {
	Method  string            "json:\"method\""
	Path    string            "json:\"path\""
	Headers map[string]string "json:\"headers\""
	Body    json.RawMessage   "json:\"body\""
}
type Reply struct {
	Status int "json:\"status\""
	Body   any "json:\"body\""
}

type Call struct {
	Method, Path, Policy               string
	Resource, Operation, ID, Principal string
	Input                              json.RawMessage
}

var (
	ErrInvalid   = errors.New("invalid input")
	ErrForbidden = errors.New("operation forbidden")
	ErrNotFound  = errors.New("record not found")
	ErrConflict  = errors.New("conflict")
)

// Input keeps an omitted field distinct from a null value, false, zero or empty text.
type Input[T any] struct {
	Present bool
	Value   *T
}

func (v *Input[T]) UnmarshalJSON(data []byte) error {
	var value *T
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	v.Present, v.Value = true, value
	return nil
}
`;

export const goHost = String.raw`package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"unicode/utf8"

	"srijika.local/service"
	"srijika.local/service/model"
)

const maxFrame = 1 << 20

func process(s *service.Service, line []byte) model.Reply {
	if len(line) > maxFrame {
		return model.Reply{Status: 413, Body: map[string]string{"error": "Request too large."}}
	}
	var req model.Request
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.DisallowUnknownFields()
	if !utf8.Valid(line) || !json.Valid(line) || decoder.Decode(&req) != nil || req.Method == "" || req.Path == "" {
		return model.Reply{Status: 400, Body: map[string]string{"error": "Invalid input."}}
	}
	return s.Dispatch(context.Background(), req)
}

func run(in io.Reader, out io.Writer) error {
	s := service.New(service.NewMemory())
	r := bufio.NewReaderSize(in, maxFrame+2)
	w := json.NewEncoder(out)
	w.SetEscapeHTML(false)
	for {
		line, err := r.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			for errors.Is(err, bufio.ErrBufferFull) {
				_, err = r.ReadSlice('\n')
			}
			line = make([]byte, maxFrame+1)
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		if len(line) > 0 {
			if writeErr := w.Encode(process(s, bytes.TrimSuffix(line, []byte{'\n'}))); writeErr != nil {
				return writeErr
			}
		}
		if err != nil {
			return nil
		}
	}
}

func main() {
	if run(os.Stdin, os.Stdout) != nil {
		os.Exit(1)
	}
}
`;
