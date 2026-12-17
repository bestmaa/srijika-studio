package main

import (
	"context"
	"flag"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
	"srijika.local/service"
)

func run() error {
	port := flag.Int("port", 0, "Loopback port")
	direct := flag.Bool("direct", false, "Read one JSON request per line")
	flag.Parse()
	if flag.NArg() != 0 || *port < 0 || *port > 65535 || *direct && *port != 0 {
		return flag.ErrHelp
	}
	db, err := postgres.FromEnv(context.Background(), postgres.Settings{})
	if err != nil {
		return err
	}
	defer db.Close()
	s, err := service.New(db)
	if err != nil {
		return err
	}
	if *direct {
		return stdio(s)
	}
	return serve(s, *port)
}
