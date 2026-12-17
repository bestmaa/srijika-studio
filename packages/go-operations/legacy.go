package operations

import "context"

func policyActor(name string) Actor {
	return Actor{Principal: name, Permit: func(string, string) bool { return true }}
}

// String principals are valid only for services that rely solely on named policies.
func (s *Service) Capabilities(ctx context.Context, principal, resource, id string) Reply {
	if s.hooks.Resolve != nil {
		return reject(Denied())
	}
	return s.CapabilitiesFor(ctx, policyActor(principal), resource, id)
}
