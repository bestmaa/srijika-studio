package operations

import (
	"context"
	"strings"
)

func (s *Service) Dispatch(ctx context.Context, req Request) (reply Reply) {
	defer func() {
		if recover() != nil {
			reply = reject(Internal())
		}
	}()
	if err := ctx.Err(); err != nil {
		return reject(err)
	}
	path, query, _ := strings.Cut(req.Path, "?")
	r, id, err := s.match(req.Method, path)
	if err != nil {
		return reject(err)
	}
	if err = req.validate(); err != nil {
		return reject(err)
	}
	actor, err := s.hooks.Authenticate(ctx, req.clone())
	if err != nil {
		return reject(err)
	}
	return s.run(ctx, r, id, query, actor, req.Body)
}
