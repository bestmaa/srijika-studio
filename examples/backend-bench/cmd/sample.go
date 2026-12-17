package main

type sample struct {
	Elapsed int64   `json:"elapsedNs"`
	Times   []int64 `json:"samplesNs"`
	Results []int64 `json:"results"`
	Errors  int     `json:"errors"`
}

func (r *sample) countFailures() {
	for _, v := range r.Results {
		if v < 0 {
			r.Errors++
		}
	}
}
