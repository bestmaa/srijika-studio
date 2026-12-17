package gateways

import "runtime"

// Platform identifies the executable using the same key as the Node.js host.
func Platform() string {
	os, arch := runtime.GOOS, runtime.GOARCH
	if os == "windows" {
		os = "win32"
	}
	switch arch {
	case "amd64":
		arch = "x64"
	case "386":
		arch = "ia32"
	case "ppc64le":
		arch = "ppc64"
	case "mipsle":
		arch = "mipsel"
	}
	return os + "-" + arch
}
