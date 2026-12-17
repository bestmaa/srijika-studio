package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

type Config struct {
	Directory, Origin string
	Admin, LocalHTTP  bool
}
type Local struct {
	db               storage.Database
	dir, origin      string
	admin, localHTTP bool
}
