// Package gateways binds versioned cross-language workers to named operations.
package gateways

import (
	"context"
	"sync"
)

type Binding struct {
	Executables map[string]string
	URL         string
	Headers     map[string]string
}

type Client struct {
	entries map[string]*gateway
	mu      sync.Mutex
	active  map[context.Context]context.CancelFunc
	closed  bool
	calls   sync.WaitGroup
}

type Bound struct {
	client    *Client
	operation string
}

func (c *Client) ForOperation(operation string) Bound {
	return Bound{c, operation}
}
