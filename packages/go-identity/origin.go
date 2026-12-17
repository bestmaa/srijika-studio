package identity

import operations "github.com/bestmaa/srijika-studio/packages/go-operations"

func (l *Local) validOrigin(req operations.Request) bool {
	origin, has := req.Headers["origin"]
	return req.Method == "GET" || !has || l.origin != "" && origin == l.origin
}

func (l *Local) CheckOrigin(req operations.Request) error {
	return l.prepareOrigin(&req)
}

func (l *Local) prepareOrigin(req *operations.Request) error {
	if err := req.NormalizeHeaders(); err != nil {
		return err
	}
	if _, sent := req.Headers["cookie"]; sent && !l.validOrigin(*req) {
		return operations.OriginDenied()
	}
	return nil
}

func (l *Local) prepareSession(req *operations.Request) error {
	if err := l.prepareOrigin(req); err != nil {
		return err
	}
	if _, supplied := req.Headers["authorization"]; supplied {
		return operations.Denied()
	}
	return nil
}
