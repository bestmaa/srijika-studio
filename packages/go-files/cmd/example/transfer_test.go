package main

import (
	"io"
	"strings"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func TestProviderContract(t *testing.T) {
	for _, p := range providers(t) {
		ctx := t.Context()
		if _, err := p.Put(ctx, objectKey, strings.NewReader("")); err != files.ErrSize {
			t.Fatal(err)
		}
		tooMuch := strings.NewReader(strings.Repeat("x", files.DefaultLimit+1))
		if _, err := p.Put(ctx, objectKey, tooMuch); err != files.ErrSize {
			t.Fatal(err)
		}
		src, dst := io.Pipe()
		go func() { dst.Write([]byte("part")); dst.CloseWithError(io.ErrUnexpectedEOF) }()
		if _, err := p.Put(ctx, objectKey, src); err != files.ErrUnavailable {
			t.Fatal(err)
		}
		if _, err := p.Stat(ctx, objectKey); err != files.ErrMissing {
			t.Fatal(err)
		}
	}
}
