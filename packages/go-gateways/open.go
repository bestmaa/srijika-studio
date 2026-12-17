package gateways

import "context"

// New validates all bindings without launching a worker or connecting to a server.
func New(root string, contracts []byte, bindings map[string]Binding) (*Client, error) {
	if len(contracts) > 256*1024 {
		return nil, configuration
	}
	doc, ok := decode(contracts)
	specs, object := doc["gateways"].(map[string]any)
	if !ok || len(doc) != 2 || !one(doc["version"]) || !object || len(specs) > 64 || len(specs) != len(bindings) {
		return nil, configuration
	}
	c := &Client{entries: make(map[string]*gateway), active: make(map[context.Context]context.CancelFunc)}
	for name, value := range specs {
		b, found := bindings[name]
		g, err := bind(root, value, b)
		if !found || !identifier.MatchString(name) || err != nil {
			return nil, configuration
		}
		c.entries[name] = g
	}
	return c, nil
}
