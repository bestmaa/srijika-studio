package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func main() {
	if run() != nil {
		fmt.Fprintln(os.Stderr, "File provider check failed.")
		os.Exit(1)
	}
	fmt.Println("Verified local and memory providers with the same file ID.")
}

func run() error {
	base, err := os.MkdirTemp("", "files-")
	if err != nil {
		return files.ErrUnavailable
	}
	defer os.RemoveAll(base)
	local, err := files.OpenLocal(filepath.Join(base, "objects"), 0)
	if err != nil {
		return err
	}
	defer local.Close()
	return exercise(context.Background(), local)
}
