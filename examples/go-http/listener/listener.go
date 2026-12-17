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

func Listen(port int, deadline time.Duration, build func(origin string) (http.Handler, error)) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		return err
	}
	handler, err := build("http://" + listener.Addr().String())
	if err != nil {
		listener.Close()
		return err
	}
	srv := server(handler, deadline)
	return runUntilStopped(ctx, srv, &listening{Listener: listener}, deadline+2*time.Second)
}
