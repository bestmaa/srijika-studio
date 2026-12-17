package gateways

func destination(root string, mode any, b Binding) (transport, error) {
	if mode == "native" && b.URL == "" && b.Headers == nil {
		return native(root, b.Executables[Platform()])
	}
	if mode == "http" && b.Executables == nil {
		return remote(b)
	}
	return nil, configuration
}
