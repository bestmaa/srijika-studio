package main

import (
	"strings"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func TestDuplicateDoesNotDeleteOriginal(t *testing.T) {
	ctx := t.Context()
	for _, p := range providers(t) {
		service := documents{store: p, owner: "owner"}
		if err := seed(ctx, &service); err != nil {
			t.Fatal(err)
		}
		err := service.upload(ctx, "owner", strings.NewReader("different bytes"), record)
		if err != files.ErrExists {
			t.Fatal(err)
		}
		if err = verify(ctx, &service); err != nil {
			t.Fatal(err)
		}
	}
}
