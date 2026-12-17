package listener

import (
	"fmt"
	"net"
	"sync"
)

type listening struct {
	net.Listener
	once sync.Once
}

// Publish the bound address only after Serve starts accepting connections.
func (l *listening) Accept() (net.Conn, error) {
	l.once.Do(func() { fmt.Println("http://" + l.Addr().String()) })
	return l.Listener.Accept()
}
