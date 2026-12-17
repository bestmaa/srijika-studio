//go:build unix

package identity

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRejectSharedInstallationDirectory(t *testing.T) {
	local := &Local{dir: t.TempDir(), admin: true}
	dir := filepath.Join(local.dir, ".srijika")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0770); err != nil {
		t.Fatal(err)
	}
	if local.ensure() == nil {
		t.Fatal("accepted shared write access")
	}
}
