package gateways

import "runtime"

// Platform identifies the executable using the same key as the Node.js host.
func Platform() string {
	return platformKey(runtime.GOOS, runtime.GOARCH)
}

func platformKey(os, arch string) string {
	switch os {
	case "windows":
		os = "win32"
	case "solaris", "illumos":
		os = "sunos"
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
