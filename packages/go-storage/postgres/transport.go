package postgres

import (
	"net"
	"net/url"
	"path/filepath"
)

func transport(opts url.Values, host string) bool {
	for key, values := range opts {
		if len(values) != 1 || values[0] == "" || (key != "sslmode" && key != "sslrootcert") {
			return false
		}
	}
	cert := opts.Get("sslrootcert")
	if cert != "" && !filepath.IsAbs(cert) {
		return false
	}
	opts.Set("sslcertmode", "disable")
	switch opts.Get("sslmode") {
	case "disable":
		return net.ParseIP(host).IsLoopback() && cert == ""
	case "", "require", "verify-full":
		opts.Set("sslmode", "verify-full")
		return true
	default:
		return false
	}
}
