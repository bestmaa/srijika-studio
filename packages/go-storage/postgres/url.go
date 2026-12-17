package postgres

import (
	"net"
	"net/url"
	"strings"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func endpoint(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Hostname() == "" ||
		u.Fragment != "" || u.User.Username() == "" || strings.ContainsAny(u.Hostname(), ",%/") {
		return "", storage.ErrConfiguration
	}
	if password, _ := u.User.Password(); password == "" || len(u.Path) < 2 || strings.Contains(u.Path[1:], "/") {
		return "", storage.ErrConfiguration
	}
	if u.Port() == "" {
		u.Host = net.JoinHostPort(u.Hostname(), "5432")
	}
	opts, err := url.ParseQuery(u.RawQuery)
	if err != nil || !transport(opts, u.Hostname()) {
		return "", storage.ErrConfiguration
	}
	u.RawQuery = opts.Encode()
	return u.String(), nil
}
