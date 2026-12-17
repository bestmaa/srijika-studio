package gateways

import "testing"

func TestPlatformKey(t *testing.T) {
	for _, tc := range []struct{ os, arch, key string }{
		{"windows", "386", "win32-ia32"},
		{"darwin", "arm64", "darwin-arm64"},
		{"linux", "amd64", "linux-x64"},
		{"solaris", "amd64", "sunos-x64"},
		{"illumos", "amd64", "sunos-x64"},
		{"linux", "ppc64le", "linux-ppc64"},
		{"linux", "mipsle", "linux-mipsel"},
	} {
		if got := platformKey(tc.os, tc.arch); got != tc.key {
			t.Errorf("platformKey(%q, %q) = %q, want %q", tc.os, tc.arch, got, tc.key)
		}
	}
}
