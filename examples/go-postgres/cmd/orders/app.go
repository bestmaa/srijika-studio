package main

import (
	identity "github.com/bestmaa/srijika-studio/packages/go-identity"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"os"
	"srijika.local/service"
)

func application(db storage.Database, root, origin string) (*app, error) {
	a := &app{admin: root != "" && os.Getenv("SRIJIKA_ADMIN_ENABLED") != "false"}
	hooks := service.Bindings()
	var err error
	if root != "" {
		if v := os.Getenv("SRIJIKA_ORIGIN"); v != "" {
			origin = v
		}
		a.local, err = identity.New(db, identity.Config{Routes: routeCodes(), Directory: root, Origin: origin, Admin: a.admin, LocalHTTP: os.Getenv("SRIJIKA_LOCAL_HTTP") == "1"})
		if err != nil {
			return nil, err
		}
		a.bind(&hooks)
	}
	a.Service, err = service.NewWithBindings(db, hooks)
	return a, err
}
