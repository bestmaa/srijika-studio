package cache

import "context"

type outage struct {
	Provider
	down bool
}

func (o *outage) Read(ctx context.Context, k Key) (Entry, bool, error) {
	e, ok, err := o.Provider.Read(ctx, k)
	if o.down {
		return e, ok, unavailable
	}
	return e, ok, err
}

func (o *outage) Write(ctx context.Context, e Entry) error {
	if o.down {
		return unavailable
	}
	return o.Provider.Write(ctx, e)
}

func (o *outage) Invalidate(context.Context, [32]byte) error {
	return unavailable
}
