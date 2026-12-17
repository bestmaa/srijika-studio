package gateways

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func started(t *testing.T, root string) int {
	marker := filepath.Join(root, "started")
	limit := time.Now().Add(3 * time.Second)
	for time.Now().Before(limit) {
		data, _ := os.ReadFile(marker)
		if pid, err := strconv.Atoi(string(data)); err == nil {
			if err := os.Remove(marker); err != nil {
				t.Fatal(err)
			}
			return pid
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("worker did not start")
	return 0
}
