package server

import (
	"flag"
	"os"
	"time"
)

func settings() (int, int, time.Duration) {
	port := flag.Int("port", 0, "Loopback port, zero chooses a free port")
	limit := flag.Int("concurrency", 32, "Maximum active requests")
	ms := flag.Int("deadline-ms", 5000, "Request deadline in milliseconds")
	flag.Parse()
	if *port < 0 || *port > 65535 || *ms < 1 || *ms > 120000 || flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	deadline := time.Duration(*ms) * time.Millisecond
	return *port, *limit, deadline
}
