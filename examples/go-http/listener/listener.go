package listener

import (
	"context"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"
)

func Serve(handler http.Handler, port int, deadline time.Duration) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		return err
	}
	srv := &http.Server{
		Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second,
		ReadTimeout: deadline + 5*time.Second, WriteTimeout: deadline + 5*time.Second,
		MaxHeaderBytes: 32 << 10,
	}
	return runUntilStopped(ctx, srv, &listening{Listener: listener}, deadline+2*time.Second)
}
