package main

// Only the parts used by the two operations are read from the local compiler output.
type field struct {
	Type                                         string
	Primary, Private, Writable, Required, Unique bool
	References                                   string
}

type operation struct {
	Method, Path, Policy, Action string
	Success                      int
}

type resource struct {
	ID         string
	Fields     map[string]field
	Operations map[string]operation
}

type model struct {
	Kind      string
	Version   int
	Resources []resource
	Scalars   map[string]string
}

type api struct {
	create, read operation
	fields       map[string]field
	store        repository
}
