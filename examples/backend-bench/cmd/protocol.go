package main

type batch struct {
	Kind        string `json:"kind"`
	Count       int    `json:"count"`
	Concurrency int    `json:"concurrency"`
}

func (s batch) valid() bool {
	if s.Concurrency < 1 || s.Concurrency > 16 || s.Count < 1 {
		return false
	}
	switch s.Kind {
	case "queue":
		return s.Count <= 1024
	case "json", "gateway":
		return s.Count <= 10000
	}
	return false
}
