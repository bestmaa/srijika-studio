export const externalHost = `package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"srijika.local/service"
	"srijika.local/service/model"
)

type app struct{ *service.Service }

func application(db storage.Database, _, _ string) (*app, error) {
	s, err := service.New(db)
	if err != nil {
		return nil, err
	}
	return &app{s}, nil
}

func (a *app) module(ctx context.Context, req model.Request) (model.Reply, string) {
	return a.Dispatch(ctx, req), ""
}
`;

export function options(directOnly: boolean) {
  const port = directOnly ? '' : '	f.IntVar(&c.port, "port", 0, "Loopback port")\n';
  const invalid = directOnly
    ? '!c.direct'
    : 'c.port < 0 || c.port > 65535 || c.direct && c.port != 0';
  return `package main

import (
	"bytes"
	"flag"
	"fmt"
	"os"
)

func options() (config, error) {
	var c config
	f := flag.NewFlagSet("orders", flag.ContinueOnError)
	var usage bytes.Buffer
	f.SetOutput(&usage)
${port}	f.BoolVar(&c.direct, "direct", false, "Read one JSON request per line")
	err := f.Parse(os.Args[1:])
	if err == flag.ErrHelp {
		fmt.Print(usage.String())
		return config{}, err
	}
	if err != nil || f.NArg() != 0 || ${invalid} {
		return config{}, fmt.Errorf("invalid options")
	}
	return c, nil
}
`;
}

export const directRun = `package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func run() error {
	if _, err := options(); err != nil {
		return err
	}
	db, err := postgres.FromEnv(context.Background(), postgres.Settings{})
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err := preflight(db); err != nil {
		return err
	}
	a, err := application(db, "", "")
	if err != nil {
		return err
	}
	return stdio(a)
}
`;

export function router(custom: boolean) {
  const imports = custom
    ? '"example.org/orders-http/routing"\n\t"srijika.local/service"'
    : '"example.org/orders-http/standard"';
  const registration = custom
    ? `	// Keep application routes separate from managed operations.
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	ops := service.Operations()
	for _, op := range ops {
		if !strings.HasSuffix(op.Path, "/") {
			mux.Handle(op.Method+" "+routing.Pattern(op.Path), host.Handler(op))
		}
	}
	return host.WithTrailingSlashes(routing.Canonical(mux), ops), nil`
    : '	return standard.WithAliases(mux, host, 404), nil';
  return `package main

import (
	"net/http"
${custom ? '	"strings"\n' : ''}	"time"

	"example.org/orders-http/adapter"
	${imports}
)

func (a *app) router(deadline time.Duration, h health) (http.Handler, error) {
	host, err := adapter.New(a, adapter.Options{Concurrency: 32, Deadline: deadline})
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /readyz", h.readiness())
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
${registration}
}
`;
}
