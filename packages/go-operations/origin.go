package operations

func OriginDenied() error { return problem(403, "Origin denied.") }
