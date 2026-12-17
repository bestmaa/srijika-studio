package main

import (
	"context"
	"flag"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func run() error {
	port := flag.Int("port", 0, "Loopback port")
	direct := flag.Bool("direct", false, "Read one JSON request per line")
	root := flag.String("managed", "", "Enable local accounts with the API directory")
	flag.Parse()
	if flag.NArg() != 0 || *port < 0 || *port > 65535 || *direct && *port != 0 {
		return flag.ErrHelp
	}
	db, err := postgres.FromEnv(context.Background(), postgres.Settings{})
	if err != nil {
		return err
	}
	defer db.Close()
	if !*direct {
		return serve(db, *port, *root)
	}
	a, err := application(db, *root, "")
	if err != nil {
		return err
	}
	return stdio(a)
}
