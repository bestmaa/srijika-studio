package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

type Config struct {
	Routes            []string
	Directory, Origin string
	Admin, LocalHTTP  bool
}
type Local struct {
	routes           []string
	db               storage.Database
	dir, origin      string
	admin, localHTTP bool
}
