package main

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
	f.IntVar(&c.port, "port", 0, "Loopback port")
	f.BoolVar(&c.direct, "direct", false, "Read one JSON request per line")
	f.StringVar(&c.root, "managed", "", "Enable local accounts with the API directory")
	err := f.Parse(os.Args[1:])
	if err == flag.ErrHelp {
		fmt.Print(usage.String())
		return config{}, err
	}
	if err != nil || f.NArg() != 0 || c.port < 0 || c.port > 65535 || c.direct && c.port != 0 {
		return config{}, fmt.Errorf("invalid options")
	}
	return c, nil
}
