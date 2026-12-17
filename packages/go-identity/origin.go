package identity

import operations "github.com/bestmaa/srijika-studio/packages/go-operations"

func (l *Local) validOrigin(req operations.Request) bool {
	origin, has := req.Headers["origin"]
	return req.Method == "GET" || !has || l.origin != "" && origin == l.origin
}

func (l *Local) CheckOrigin(req operations.Request) error {
	if _, sent := req.Headers["cookie"]; sent && !l.validOrigin(req) {
		return operations.OriginDenied()
	}
	return nil
}
