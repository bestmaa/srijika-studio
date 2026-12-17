package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func run() error {
	cfg, err := options()
	if err != nil {
		return err
	}
	db, err := postgres.FromEnv(context.Background(), postgres.Settings{})
	if err != nil {
		return err
	}
	defer db.Close()
	h, err := preflight(db)
	if err != nil {
		return err
	}
	if !cfg.direct {
		return h.serve(cfg.port, cfg.root)
	}
	a, err := application(db, cfg.root, "")
	if err != nil {
		return err
	}
	return stdio(a)
}
