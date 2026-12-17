package main

import (
	"sync"
	"time"
)

func measure(h host, s batch) (sample, bool) {
	work, closeJobs := task(h, s)
	if work == nil {
		return sample{}, false
	}
	defer closeJobs()
	reply := sample{Times: make([]int64, s.Count), Results: make([]int64, s.Count)}
	start := time.Now()
	for i := 0; i < s.Count; i += s.Concurrency {
		wave := time.Now()
		var workers sync.WaitGroup
		for j := i; j < min(i+s.Concurrency, s.Count); j++ {
			workers.Go(func() {
				reply.Results[j] = work(j)
				reply.Times[j] = time.Since(wave).Nanoseconds()
			})
		}
		workers.Wait()
	}
	reply.Elapsed = time.Since(start).Nanoseconds()
	reply.countFailures()
	return reply, true
}
