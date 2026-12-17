package main

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"srijika.local/service"
)

type app struct {
	*service.Service
	local *identity.Local
	admin bool
}
