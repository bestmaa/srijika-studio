package operations

import "context"

type Account struct {
	ID, Username string
	Owner        bool
}
type Actor struct {
	Principal string
	Account   *Account
	Permit    func(method, template string) bool
}

func (a Actor) allows(r endpoint) bool {
	if a.Permit == nil || !a.Permit(r.Method, r.Canonical) {
		return false
	}
	return r.Path == r.Canonical || a.Permit(r.Method, r.Path)
}
func (s *Service) resolve(ctx context.Context, req Request) (Actor, error) {
	if s.hooks.Resolve != nil {
		return s.hooks.Resolve(ctx, req)
	}
	name, err := s.hooks.Authenticate(ctx, req)
	return policyActor(name), err
}
