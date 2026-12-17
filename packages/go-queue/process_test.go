package queue

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// A worker exits without acknowledging or closing its handle.
func TestProcessRestart(t *testing.T) {
	const key = "SRIJIKA_TEST_QUEUE_DIRECTORY"
	if path := os.Getenv(key); path != "" {
		abruptExit(t, path)
		return
	}
	path := filepath.Join(t.TempDir(), "jobs")
	ctx, stop := context.WithTimeout(t.Context(), 10*time.Second)
	defer stop()
	child := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestProcessRestart$")
	child.Env = []string{key + "=" + path}
	expect(t, child.Run(), nil)
	recovered(t, path)
}
