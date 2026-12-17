package main

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
	"srijika.local/service"
)

func run(ctx context.Context) error {
	req, err := request()
	if err != nil {
		return err
	}
	hooks, closeClient, err := service.OpenBindings(".", endpoints())
	if err != nil {
		return err
	}
	defer closeClient()
	db, err := postgres.FromEnv(ctx, postgres.Settings{})
	if err != nil {
		return err
	}
	defer db.Close()
	api, err := service.NewWithBindings(db, hooks)
	if err != nil {
		return err
	}
	return respond(api.Dispatch(ctx, req))
}
