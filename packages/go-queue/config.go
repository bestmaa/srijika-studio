package queue

import "time"

const (
	maxWorkers      = 1024
	maxDelayMS      = 86400000
	maxTimeMS       = 8640000000000000
	maxPayload      = 64 << 10
	maxEntries      = 10000
	maxSnapshot     = 32 << 20
	maxTotalPayload = 8 << 20
)

// Config limits leases across claimers of one store. NowMS is a test clock.
type Config struct {
	Concurrency int
	LeaseMS     int64
	NowMS       func() int64
}

func (c Config) valid() bool {
	return c.Concurrency > 0 && c.Concurrency <= maxWorkers && c.LeaseMS > 0 && c.LeaseMS <= maxDelayMS
}

func nowMS() int64 { return time.Now().UnixMilli() }
